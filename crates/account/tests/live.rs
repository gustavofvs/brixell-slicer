//! The client against a real server, with throwaway accounts. Ignored because
//! it needs one: point `BRIXELL_ACCOUNT_URL` and `BRIXELL_ACCOUNT_KEY` at a test
//! project that confirms e-mails by itself, then
//! `cargo test -p brixell-account --test live -- --ignored`.

use brixell_account::{AccountError, Client, Gallery, Server, Session, Sort};
use brixell_core::community::SharedSetup;

/// A new account, signed in the way the app is after its first start.
async fn person(client: &Client, server: &Server) -> Session {
    let email = format!("{}@example.com", uuid::Uuid::new_v4());
    let answer: serde_json::Value = reqwest::Client::new()
        .post(format!("{}/auth/v1/signup", server.url))
        .header("apikey", &server.key)
        .json(&serde_json::json!({"email": email, "password": "throwaway-password"}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let refresh = answer["refresh_token"].as_str().expect("a session");
    client.renew(refresh).await.unwrap()
}

/// Only reads: safe against the real server, which is what it is for.
#[tokio::test]
#[ignore = "needs the network"]
async fn gallery_opens_signed_out() {
    let client = Client::new(Server::current().unwrap()).unwrap();
    client.gallery(None, &Gallery::default()).await.unwrap();
}

#[tokio::test]
#[ignore = "needs an account server"]
async fn share_find_like_report_and_erase() {
    // Without these it would create accounts on the real server.
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
    let server = Server {
        url: var("BRIXELL_ACCOUNT_URL"),
        key: var("BRIXELL_ACCOUNT_KEY"),
    };
    let client = Client::new(server.clone()).unwrap();
    let (ana, bia) = (
        person(&client, &server).await,
        person(&client, &server).await,
    );
    let tag = uuid::Uuid::new_v4().simple().to_string();
    let name = format!("ana-{}", &tag[..8]);
    assert_eq!(client.me(&ana).await.unwrap().username, None);
    client.set_username(&ana, &name).await.unwrap();
    assert!(matches!(
        client.set_username(&bia, &name).await,
        Err(AccountError::Taken)
    ));

    let mut setup: SharedSetup = serde_json::from_value(serde_json::json!({
        "format": 1, "name": format!("Forte {tag}"), "author": name,
        "description": "Quatro paredes para peças que levam carga.",
        "printer": "Anycubic Kobra 4 0.4 nozzle",
        "process": {"base": "x", "values": {"wall_loops": 4}},
        "appVersion": "0.2.0"
    }))
    .unwrap();
    let id = client.publish(&ana, None, &setup).await.unwrap();
    assert!(matches!(
        client.publish(&ana, None, &setup).await,
        Err(AccountError::Taken)
    ));
    setup.description = "Cinco paredes agora, para levar mais carga.".into();
    assert_eq!(client.publish(&ana, Some(id), &setup).await.unwrap(), id);

    let search = Gallery {
        query: tag.clone(),
        sort: Sort::New,
        ..Default::default()
    };
    let seen = client.gallery(None, &search).await.unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].author, name);
    assert!(!seen[0].mine);

    client.like(&bia, id, true).await.unwrap();
    client.report(&bia, id, "só um teste").await.unwrap();
    let seen = client.gallery(Some(&bia), &search).await.unwrap();
    assert!(seen[0].liked && seen[0].likes == 1);
    client.like(&bia, id, false).await.unwrap();

    // A print counts once, for someone else's setup only.
    let print = uuid::Uuid::new_v4();
    assert!(client.count_print(&bia, id, print, true).await.unwrap());
    assert!(!client.count_print(&bia, id, print, true).await.unwrap());
    assert!(
        !client
            .count_print(&ana, id, uuid::Uuid::new_v4(), true)
            .await
            .unwrap()
    );
    let page = client.creator(&name).await.unwrap().unwrap();
    assert_eq!(
        (page.settings, page.prints, page.people, page.approval),
        (1, 1, 1, Some(100))
    );
    assert!(client.creator("nobody-here").await.unwrap().is_none());
    let hers = Gallery {
        author: Some(name.clone()),
        ..Default::default()
    };
    let seen = client.gallery(None, &hers).await.unwrap();
    assert_eq!((seen.len(), seen[0].prints), (1, 1));
    let plugin = [format!("test-{tag}").to_lowercase()];
    client.use_plugin(&bia, &plugin[0], true).await.unwrap();
    assert_eq!(client.plugin_people(&plugin).await.unwrap()[&plugin[0]], 1);
    client.forget_uses(&bia).await.unwrap();
    assert!(client.plugin_people(&plugin).await.unwrap().is_empty());
    assert_eq!(client.creator(&name).await.unwrap().unwrap().prints, 0);

    // Someone else's setup stays as it is.
    assert!(client.publish(&bia, Some(id), &setup).await.is_err());
    let _ = client.unpublish(&bia, id).await;
    assert!(client.moderate(&bia, id, true).await.is_err());
    assert_eq!(client.gallery(None, &search).await.unwrap().len(), 1);

    client.delete_account(&ana).await.unwrap();
    assert!(client.gallery(None, &search).await.unwrap().is_empty());
    assert!(client.renew(&ana.refresh).await.is_err());
    client.delete_account(&bia).await.unwrap();
}
