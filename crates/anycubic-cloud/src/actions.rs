//! Orders the printer panel sends: temperatures, fan, light, print speed,
//! moving the axes, ACE drying and feeding.
//!
//! Two shapes reach the cloud. Orders aimed at the printer itself carry the
//! order id as text and no project at all: Anycubic's own slicer sends them
//! that way, and the cloud quietly ignores a move sent with a number or with
//! `project_id: 0` while still answering "Operation successful". ACE orders
//! and print settings go with a project id, like pause and resume.
//!
//! Every value is checked here before anything is sent, so a wrong number
//! never reaches a heater or a motor.

use crate::{CloudError, Problem};
use serde::Deserialize;
use serde_json::{Value, json};

pub const NOZZLE_MAX: u32 = 300;
pub const BED_MAX: u32 = 110;
pub const DRY_TEMP: std::ops::RangeInclusive<u32> = 35..=55;
pub const DRY_MINUTES: std::ops::RangeInclusive<u32> = 30..=1440;
pub const MOVE_MM: std::ops::RangeInclusive<u32> = 1..=50;
/// Light type of the camera light on recent Kobras, when the printer did not say.
pub const DEFAULT_LIGHT_TYPE: i64 = 2;

const ORDER_PRINT_SETTINGS: i64 = 6;
const ORDER_MOVE_AXIS: i64 = 201;
const ORDER_DRY: i64 = 1207;
const ORDER_FEED: i64 = 1208;
const ORDER_AUTO_FEED: i64 = 1212;
const ORDER_MOTORS_OFF: i64 = 1213;
const ORDER_TEMPERATURE: i64 = 1216;
const ORDER_FAN: i64 = 1221;
const ORDER_LIGHT: i64 = 1233;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Axis {
    X,
    Y,
    Z,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HomeAxis {
    /// X and Y together, as the printer does it.
    Xy,
    Z,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PrinterAction {
    /// Heat (or switch off with 0) the nozzle, the bed or both.
    Temperature {
        nozzle: Option<u32>,
        bed: Option<u32>,
    },
    /// Part cooling fan, 0 to 100 %.
    Fan {
        percent: u32,
    },
    Light {
        on: bool,
        light_type: Option<i64>,
    },
    /// Print speed mode of the running job.
    SpeedMode {
        project_id: i64,
        mode: i64,
    },
    /// Moves one axis; `mm` is negative to go back.
    Move {
        axis: Axis,
        mm: i32,
    },
    Home {
        axis: HomeAxis,
    },
    /// Lets the axes be moved by hand.
    MotorsOff,
    Dry {
        box_id: i64,
        temp: u32,
        minutes: u32,
    },
    StopDrying {
        box_id: i64,
    },
    /// Loads the filament of one slot of the box (0 to 3) into the head.
    Feed {
        box_id: i64,
        slot: u32,
    },
    /// Pulls the loaded filament back into the box.
    Retract {
        box_id: i64,
    },
    AutoFeed {
        box_id: i64,
        on: bool,
    },
}

impl PrinterAction {
    /// Moves the head: refused while a job prints.
    pub fn moves(&self) -> bool {
        matches!(
            self,
            Self::Move { .. } | Self::Home { .. } | Self::MotorsOff
        )
    }
}

fn out_of_range() -> CloudError {
    CloudError::Invalid(Problem::OutOfRange)
}

fn printer_order(printer_id: i64, order: i64, data: Value) -> Value {
    json!({
        "order_id": order.to_string(),
        "printer_id": printer_id,
        "data": data,
    })
}

fn project_order(printer_id: i64, project_id: i64, order: i64, data: Value) -> Value {
    json!({
        "order_id": order,
        "printer_id": printer_id,
        "project_id": project_id,
        "data": data,
    })
}

fn box_order(printer_id: i64, order: i64, entry: Value) -> Value {
    project_order(printer_id, 0, order, json!({ "multi_color_box": [entry] }))
}

/// Body of `sendOrder` for one action, after checking its values.
pub(crate) fn action_order(printer_id: i64, action: &PrinterAction) -> Result<Value, CloudError> {
    Ok(match *action {
        PrinterAction::Temperature { nozzle, bed } => {
            if nozzle.is_some_and(|n| n > NOZZLE_MAX) || bed.is_some_and(|b| b > BED_MAX) {
                return Err(out_of_range());
            }
            // type: 0 nozzle, 1 bed, 2 both; the other one goes as 0.
            let kind = match (nozzle, bed) {
                (Some(_), None) => 0,
                (None, Some(_)) => 1,
                (Some(_), Some(_)) => 2,
                (None, None) => return Err(out_of_range()),
            };
            printer_order(
                printer_id,
                ORDER_TEMPERATURE,
                json!({
                    "type": kind,
                    "target_nozzle_temp": nozzle.unwrap_or(0),
                    "target_hotbed_temp": bed.unwrap_or(0),
                }),
            )
        }
        PrinterAction::Fan { percent } => {
            if percent > 100 {
                return Err(out_of_range());
            }
            printer_order(printer_id, ORDER_FAN, json!({ "fan_speed_pct": percent }))
        }
        PrinterAction::Light { on, light_type } => printer_order(
            printer_id,
            ORDER_LIGHT,
            json!({
                "type": light_type.unwrap_or(DEFAULT_LIGHT_TYPE),
                "status": i32::from(on),
                "brightness": if on { 100 } else { 0 },
            }),
        ),
        PrinterAction::SpeedMode { project_id, mode } => {
            if project_id <= 0 || !(0..=10).contains(&mode) {
                return Err(out_of_range());
            }
            project_order(
                printer_id,
                project_id,
                ORDER_PRINT_SETTINGS,
                json!({ "settings": { "print_speed_mode": mode } }),
            )
        }
        PrinterAction::Move { axis, mm } => {
            if !MOVE_MM.contains(&mm.unsigned_abs()) {
                return Err(out_of_range());
            }
            let axis = match axis {
                Axis::X => 1,
                Axis::Y => 2,
                Axis::Z => 3,
            };
            printer_order(
                printer_id,
                ORDER_MOVE_AXIS,
                json!({ "axis": axis, "move_type": i32::from(mm > 0), "distance": mm.unsigned_abs() }),
            )
        }
        PrinterAction::Home { axis } => printer_order(
            printer_id,
            ORDER_MOVE_AXIS,
            json!({
                "axis": match axis { HomeAxis::Xy => 4, HomeAxis::Z => 3 },
                "move_type": 2,
                "distance": 0,
            }),
        ),
        PrinterAction::MotorsOff => printer_order(printer_id, ORDER_MOTORS_OFF, Value::Null),
        PrinterAction::Dry {
            box_id,
            temp,
            minutes,
        } => {
            if !DRY_TEMP.contains(&temp) || !DRY_MINUTES.contains(&minutes) {
                return Err(out_of_range());
            }
            box_order(
                printer_id,
                ORDER_DRY,
                json!({
                    "id": box_id,
                    "drying_status": {
                        "status": 1, "target_temp": temp, "duration": minutes, "remain_time": null,
                    },
                }),
            )
        }
        PrinterAction::StopDrying { box_id } => box_order(
            printer_id,
            ORDER_DRY,
            json!({
                "id": box_id,
                "drying_status": { "status": 0, "target_temp": 0, "duration": 0, "remain_time": null },
            }),
        ),
        PrinterAction::Feed { box_id, slot } => {
            if slot > 3 {
                return Err(out_of_range());
            }
            box_order(
                printer_id,
                ORDER_FEED,
                json!({ "id": box_id, "feed_status": { "slot_index": slot, "type": 1 } }),
            )
        }
        PrinterAction::Retract { box_id } => box_order(
            printer_id,
            ORDER_FEED,
            json!({ "id": box_id, "feed_status": { "slot_index": -1, "type": 2 } }),
        ),
        PrinterAction::AutoFeed { box_id, on } => box_order(
            printer_id,
            ORDER_AUTO_FEED,
            json!({ "id": box_id, "auto_feed": i32::from(on) }),
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(a: PrinterAction) -> Value {
        action_order(42, &a).unwrap()
    }

    #[test]
    fn printer_orders_have_text_ids_and_no_project() {
        let b = body(PrinterAction::Move {
            axis: Axis::Y,
            mm: -10,
        });
        assert_eq!(b["order_id"], "201");
        assert!(b.get("project_id").is_none());
        assert_eq!(b["data"]["axis"], 2);
        assert_eq!(b["data"]["move_type"], 0);
        assert_eq!(b["data"]["distance"], 10);
        let home = body(PrinterAction::Home { axis: HomeAxis::Xy });
        assert_eq!(home["data"]["axis"], 4);
        assert_eq!(home["data"]["move_type"], 2);
        assert_eq!(body(PrinterAction::MotorsOff)["order_id"], "1213");
    }

    #[test]
    fn temperatures() {
        let b = body(PrinterAction::Temperature {
            nozzle: Some(220),
            bed: None,
        });
        assert_eq!(b["order_id"], "1216");
        assert_eq!(b["data"]["type"], 0);
        assert_eq!(b["data"]["target_hotbed_temp"], 0);
        assert_eq!(
            body(PrinterAction::Temperature {
                nozzle: None,
                bed: Some(60)
            })["data"]["type"],
            1
        );
        assert_eq!(
            body(PrinterAction::Temperature {
                nozzle: Some(0),
                bed: Some(0)
            })["data"]["type"],
            2
        );
        assert!(
            action_order(
                1,
                &PrinterAction::Temperature {
                    nozzle: Some(301),
                    bed: None
                }
            )
            .is_err()
        );
        assert!(
            action_order(
                1,
                &PrinterAction::Temperature {
                    nozzle: None,
                    bed: Some(111)
                }
            )
            .is_err()
        );
        assert!(
            action_order(
                1,
                &PrinterAction::Temperature {
                    nozzle: None,
                    bed: None
                }
            )
            .is_err()
        );
    }

    #[test]
    fn fan_light_and_speed() {
        assert_eq!(
            body(PrinterAction::Fan { percent: 40 })["data"]["fan_speed_pct"],
            40
        );
        assert!(action_order(1, &PrinterAction::Fan { percent: 101 }).is_err());
        let l = body(PrinterAction::Light {
            on: true,
            light_type: None,
        });
        assert_eq!(l["data"]["type"], DEFAULT_LIGHT_TYPE);
        assert_eq!(l["data"]["brightness"], 100);
        assert_eq!(
            body(PrinterAction::Light {
                on: false,
                light_type: Some(1)
            })["data"]["status"],
            0
        );
        let s = body(PrinterAction::SpeedMode {
            project_id: 9,
            mode: 2,
        });
        assert_eq!(s["order_id"], 6);
        assert_eq!(s["project_id"], 9);
        assert_eq!(s["data"]["settings"]["print_speed_mode"], 2);
        assert!(
            action_order(
                1,
                &PrinterAction::SpeedMode {
                    project_id: 0,
                    mode: 2
                }
            )
            .is_err()
        );
    }

    #[test]
    fn moves_are_small_steps_only() {
        assert!(
            action_order(
                1,
                &PrinterAction::Move {
                    axis: Axis::Z,
                    mm: 0
                }
            )
            .is_err()
        );
        assert!(
            action_order(
                1,
                &PrinterAction::Move {
                    axis: Axis::Z,
                    mm: 51
                }
            )
            .is_err()
        );
        assert!(
            action_order(
                1,
                &PrinterAction::Move {
                    axis: Axis::Z,
                    mm: -50
                }
            )
            .is_ok()
        );
        assert!(PrinterAction::MotorsOff.moves());
        assert!(!PrinterAction::Fan { percent: 1 }.moves());
    }

    #[test]
    fn ace_orders() {
        let d = body(PrinterAction::Dry {
            box_id: 7,
            temp: 45,
            minutes: 240,
        });
        assert_eq!(d["order_id"], 1207);
        assert_eq!(d["project_id"], 0);
        let entry = &d["data"]["multi_color_box"][0];
        assert_eq!(entry["id"], 7);
        assert_eq!(entry["drying_status"]["status"], 1);
        assert_eq!(entry["drying_status"]["duration"], 240);
        assert!(
            action_order(
                1,
                &PrinterAction::Dry {
                    box_id: 0,
                    temp: 70,
                    minutes: 60
                }
            )
            .is_err()
        );
        assert!(
            action_order(
                1,
                &PrinterAction::Dry {
                    box_id: 0,
                    temp: 45,
                    minutes: 5
                }
            )
            .is_err()
        );
        assert_eq!(
            body(PrinterAction::StopDrying { box_id: 0 })["data"]["multi_color_box"][0]["drying_status"]
                ["status"],
            0
        );

        let f = body(PrinterAction::Feed { box_id: 0, slot: 2 });
        assert_eq!(
            f["data"]["multi_color_box"][0]["feed_status"]["slot_index"],
            2
        );
        assert_eq!(f["data"]["multi_color_box"][0]["feed_status"]["type"], 1);
        assert!(action_order(1, &PrinterAction::Feed { box_id: 0, slot: 4 }).is_err());
        let r = body(PrinterAction::Retract { box_id: 0 });
        assert_eq!(r["data"]["multi_color_box"][0]["feed_status"]["type"], 2);
        assert_eq!(
            body(PrinterAction::AutoFeed {
                box_id: 0,
                on: true
            })["data"]["multi_color_box"][0]["auto_feed"],
            1
        );
    }

    #[test]
    fn reads_the_app_shape() {
        let a: PrinterAction =
            serde_json::from_value(json!({"kind": "dry", "boxId": 3, "temp": 50, "minutes": 120}))
                .unwrap();
        assert_eq!(
            a,
            PrinterAction::Dry {
                box_id: 3,
                temp: 50,
                minutes: 120
            }
        );
        let m: PrinterAction =
            serde_json::from_value(json!({"kind": "move", "axis": "z", "mm": -1})).unwrap();
        assert_eq!(
            m,
            PrinterAction::Move {
                axis: Axis::Z,
                mm: -1
            }
        );
        let h: PrinterAction =
            serde_json::from_value(json!({"kind": "home", "axis": "xy"})).unwrap();
        assert_eq!(h, PrinterAction::Home { axis: HomeAxis::Xy });
        let o: PrinterAction = serde_json::from_value(json!({"kind": "motorsOff"})).unwrap();
        assert_eq!(o, PrinterAction::MotorsOff);
    }
}
