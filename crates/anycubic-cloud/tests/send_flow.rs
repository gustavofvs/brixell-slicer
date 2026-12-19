//! Full "send to printer" flow against a fake cloud on localhost.

use brixell_anycubic_cloud::{CloudClient, CloudError, JobState, Problem, SlotMapping, WebKeys};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Debug, Clone)]
struct Seen {
    path: String,
    headers: String,
    body: Vec<u8>,
}

/// Each request gets `handler(method, path, body)` -> (status, json body).
async fn fake_cloud<F>(handler: F) -> (String, Arc<Mutex<Vec<Seen>>>)
where
    F: Fn(&str, &str, &[u8], &str) -> (u16, Value) + Send + Sync + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let seen2 = Arc::clone(&seen);
    let handler = Arc::new(handler);
    let base2 = base.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else {
                break;
            };
            let handler = Arc::clone(&handler);
            let seen = Arc::clone(&seen2);
            let base = base2.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 8192];
                let (head_end, len) = loop {
                    let n = sock.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..p]).to_lowercase();
                        let len = head
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length:"))
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        break (p + 4, len);
                    }
                };
                while buf.len() < head_end + len {
                    let n = sock.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
                let body = buf[head_end..].to_vec();
                let mut first = head.lines().next().unwrap_or_default().split(' ');
                let method = first.next().unwrap_or_default().to_owned();
                let target = first.next().unwrap_or_default().to_owned();
                let path = target.split('?').next().unwrap_or_default().to_owned();
                seen.lock().unwrap().push(Seen {
                    path: path.clone(),
                    headers: head.clone(),
                    body: body.clone(),
                });
                let (status, json) = handler(&method, &path, &body, &base);
                let text = json.to_string();
                let resp = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                    text.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            });
        }
    });
    (base, seen)
}

fn keys() -> WebKeys {
    WebKeys {
        app_id: "id".into(),
        app_key: "key".into(),
        version: "1.0.0".into(),
    }
}

fn ok(data: Value) -> (u16, Value) {
    (200, json!({"code": 1, "msg": "success", "data": data}))
}

fn printer(busy: bool) -> Value {
    json!({
        "id": 42, "name": "Kobra", "model": "Anycubic Kobra 4",
        "device_status": 1, "is_printing": if busy { 2 } else { 1 },
        "multi_color_box": [{"id": 1, "slots": [
            {"index": 0, "type": "PLA", "color": [255,255,255], "status": 5, "edit_status": 0},
            {"index": 1, "type": "PLA", "color": [0,0,0], "status": 5, "edit_status": 1}
        ]}]
    })
}

fn mapping() -> Vec<SlotMapping> {
    vec![SlotMapping {
        filament: 0,
        slot: 1,
        material: "PLA".into(),
        color: [0, 0, 0],
        grams: 3.0,
    }]
}

#[tokio::test]
async fn send_print_uploads_then_starts() {
    let (base, seen) = fake_cloud(|method, path, _body, base| match (method, path) {
        ("GET", "/api/v2/printer/info") => ok(printer(false)),
        ("POST", "/api/v2/cloud_storage/lockStorageSpace") => {
            ok(json!({"id": 5, "preSignUrl": format!("{base}/s3/obj?sig=x")}))
        }
        ("PUT", "/s3/obj") => (200, json!({})),
        ("POST", "/api/v2/profile/newUploadFile") => ok(json!({"id": 77})),
        ("POST", "/api/v2/cloud_storage/unlockStorageSpace") => ok(json!({})),
        ("POST", "/api/work/operation/sendOrder") => ok(json!({"msgid": "m-1"})),
        _ => (404, json!({})),
    })
    .await;
    let client = CloudClient::with_base("tok".into(), &format!("{base}/api"), keys()).unwrap();
    let msg = client
        .send_print(42, "vaso.gcode", b"G28\n".to_vec(), 1, &mapping())
        .await
        .unwrap();
    assert_eq!(msg, "m-1");

    let seen = seen.lock().unwrap().clone();
    let paths: Vec<&str> = seen.iter().map(|s| s.path.as_str()).collect();
    assert_eq!(
        paths,
        [
            "/api/v2/printer/info",
            "/api/v2/cloud_storage/lockStorageSpace",
            "/s3/obj",
            "/api/v2/profile/newUploadFile",
            "/api/v2/cloud_storage/unlockStorageSpace",
            "/api/work/operation/sendOrder",
        ]
    );
    // Signed API calls carry the token; the storage upload does not.
    assert!(seen[0].headers.to_lowercase().contains("xx-token: tok"));
    assert!(seen[0].headers.to_lowercase().contains("xx-signature: "));
    assert!(!seen[2].headers.to_lowercase().contains("xx-token"));
    let sent = String::from_utf8(seen[2].body.clone()).unwrap();
    assert!(
        sent.starts_with("; paint_info = "),
        "ACE header added: {sent}"
    );
    assert!(sent.ends_with("G28\n"));
    let order: Value = serde_json::from_slice(&seen[5].body).unwrap();
    assert_eq!(order["data"]["file_id"], 77);
    assert_eq!(order["ams_info"]["ams_box_mapping"][0]["ams_index"], 1);
    let unlock: Value = serde_json::from_slice(&seen[4].body).unwrap();
    assert_eq!(unlock["is_delete_cos"], 0);
}

#[tokio::test]
async fn failed_upload_releases_the_reservation() {
    let (base, seen) = fake_cloud(|method, path, _b, base| match (method, path) {
        ("POST", "/api/v2/cloud_storage/lockStorageSpace") => {
            ok(json!({"id": 5, "preSignUrl": format!("{base}/s3/obj")}))
        }
        ("PUT", "/s3/obj") => (500, json!({})),
        ("POST", "/api/v2/cloud_storage/unlockStorageSpace") => ok(json!({})),
        _ => (404, json!({})),
    })
    .await;
    let client = CloudClient::with_base("tok".into(), &format!("{base}/api"), keys()).unwrap();
    let err = client
        .upload_gcode("a.gcode", b"x".to_vec(), true)
        .await
        .unwrap_err();
    assert!(matches!(err, CloudError::Refused(_)), "{err:?}");
    let seen = seen.lock().unwrap().clone();
    let unlock = seen
        .iter()
        .find(|s| s.path.ends_with("unlockStorageSpace"))
        .expect("unlock sent");
    let body: Value = serde_json::from_slice(&unlock.body).unwrap();
    assert_eq!(body["is_delete_cos"], 1);
}

#[tokio::test]
async fn busy_printer_is_refused_before_upload() {
    let (base, seen) = fake_cloud(|method, path, _b, _| match (method, path) {
        ("GET", "/api/v2/printer/info") => ok(printer(true)),
        _ => (404, json!({})),
    })
    .await;
    let client = CloudClient::with_base("tok".into(), &format!("{base}/api"), keys()).unwrap();
    let err = client
        .send_print(42, "a.gcode", b"x".to_vec(), 1, &mapping())
        .await
        .unwrap_err();
    assert!(matches!(err, CloudError::Invalid(Problem::Busy)));
    assert_eq!(seen.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn expired_token_and_job_status() {
    let (base, _) = fake_cloud(|method, path, _b, _| match (method, path) {
        ("GET", "/api/user/profile/userInfo") => (200, json!({"code": 0, "msg": "token expired", "data": null})),
        ("GET", "/api/work/project/getProjects") => ok(json!([
            {"id": 9, "printer_id": 42, "print_status": 1, "pause": 0, "progress": 40, "remain_time": 20, "print_time": 10, "gcode_name": "vaso.gcode"}
        ])),
        _ => (404, json!({})),
    })
    .await;
    let client = CloudClient::with_base("tok".into(), &format!("{base}/api"), keys()).unwrap();
    assert!(matches!(client.user().await, Err(CloudError::Expired)));
    let job = client.current_job(42).await.unwrap().unwrap();
    assert_eq!(job.state, JobState::Printing);
    assert_eq!(job.progress, 40);
}

#[test]
fn empty_token_is_rejected() {
    assert!(matches!(
        CloudClient::new("  ".into()),
        Err(CloudError::NoToken)
    ));
}

#[tokio::test]
async fn waits_while_the_cloud_reads_the_file() {
    let tries = Arc::new(AtomicUsize::new(0));
    let t = Arc::clone(&tries);
    let (base, _) = fake_cloud(move |method, path, _b, _| match (method, path) {
        ("POST", "/api/work/operation/sendOrder") => {
            if t.fetch_add(1, Ordering::SeqCst) < 2 {
                (
                    200,
                    json!({"code": 0, "msg": "No slicer found", "data": null}),
                )
            } else {
                ok(json!({"msgid": "m-2"}))
            }
        }
        _ => (404, json!({})),
    })
    .await;
    let client = CloudClient::with_base("tok".into(), &format!("{base}/api"), keys())
        .unwrap()
        .with_read_wait(5, Duration::from_millis(10));
    assert_eq!(
        client
            .start_print(42, 77, "a.gcode", &[], true)
            .await
            .unwrap(),
        "m-2"
    );
    assert_eq!(tries.load(Ordering::SeqCst), 3);

    let (base, _) = fake_cloud(|_, _, _, _| {
        (
            200,
            json!({"code": 0, "msg": "No slicer found", "data": null}),
        )
    })
    .await;
    let client = CloudClient::with_base("tok".into(), &format!("{base}/api"), keys())
        .unwrap()
        .with_read_wait(2, Duration::from_millis(10));
    let err = client
        .start_print(42, 77, "a.gcode", &[], true)
        .await
        .unwrap_err();
    assert!(
        matches!(err, CloudError::Invalid(Problem::FileNotRead)),
        "{err:?}"
    );
}
