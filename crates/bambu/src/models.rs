//! What each model has. The code is the one the printer uses for itself, the
//! same as `modelId` in the profiles.

/// How the camera sends its picture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CameraKind {
    /// One JPEG after the other, on a port of its own.
    Jpeg,
    /// H.264 over RTSP, when the live view is on for the local network.
    Rtsp,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Model {
    pub code: &'static str,
    pub name: &'static str,
    pub camera: CameraKind,
    /// Two nozzles fed by different filaments at once.
    pub dual: bool,
    /// Keeps prints in an SD card folder of its own (`file:///sdcard/`).
    pub sdcard_url: bool,
    /// Wants 0 and 1 where the others want false and true.
    pub flags_as_numbers: bool,
    pub aux_fan: bool,
    pub chamber_fan: bool,
    /// Reads the temperature of the chamber.
    pub chamber: bool,
    /// Highest chamber temperature it can hold.
    pub chamber_max: Option<i32>,
    pub nozzle_max: i32,
    pub bed_max: i32,
    /// Watches the print for spaghetti.
    pub ai: bool,
    pub size: [f64; 3],
}

const BASE: Model = Model {
    code: "",
    name: "",
    camera: CameraKind::Rtsp,
    dual: false,
    sdcard_url: false,
    flags_as_numbers: false,
    aux_fan: true,
    chamber_fan: true,
    chamber: true,
    chamber_max: None,
    nozzle_max: 300,
    bed_max: 110,
    ai: true,
    size: [256.0, 256.0, 256.0],
};
const P1: Model = Model {
    camera: CameraKind::Jpeg,
    sdcard_url: true,
    chamber: false,
    bed_max: 100,
    ai: false,
    ..BASE
};
const A1: Model = Model {
    aux_fan: false,
    chamber_fan: false,
    ..P1
};
const H2: Model = Model {
    flags_as_numbers: true,
    chamber_max: Some(65),
    nozzle_max: 350,
    bed_max: 120,
    ..BASE
};

pub const MODELS: &[Model] = &[
    Model {
        code: "BL-P001",
        name: "Bambu Lab X1 Carbon",
        ..BASE
    },
    Model {
        code: "BL-P002",
        name: "Bambu Lab X1",
        ..BASE
    },
    Model {
        code: "C13",
        name: "Bambu Lab X1E",
        chamber_max: Some(60),
        nozzle_max: 320,
        ..BASE
    },
    Model {
        code: "C11",
        name: "Bambu Lab P1P",
        aux_fan: false,
        chamber_fan: false,
        ..P1
    },
    Model {
        code: "C12",
        name: "Bambu Lab P1S",
        ..P1
    },
    Model {
        code: "N7",
        name: "Bambu Lab P2S",
        ..BASE
    },
    Model {
        code: "N11",
        name: "Bambu Lab P3C",
        chamber_max: Some(60),
        ..BASE
    },
    Model {
        code: "N1",
        name: "Bambu Lab A1 mini",
        bed_max: 80,
        size: [180.0, 180.0, 180.0],
        ..A1
    },
    Model {
        code: "N2S",
        name: "Bambu Lab A1",
        ..A1
    },
    Model {
        code: "N9",
        name: "Bambu Lab A2L",
        size: [330.0, 320.0, 325.0],
        ..A1
    },
    Model {
        code: "O1S",
        name: "Bambu Lab H2S",
        size: [340.0, 320.0, 340.0],
        ..H2
    },
    Model {
        code: "O1D",
        name: "Bambu Lab H2D",
        dual: true,
        size: [350.0, 320.0, 325.0],
        ..H2
    },
    Model {
        code: "O1E",
        name: "Bambu Lab H2D Pro",
        dual: true,
        size: [350.0, 320.0, 325.0],
        ..H2
    },
    Model {
        code: "O1C2",
        name: "Bambu Lab H2C",
        dual: true,
        size: [330.0, 320.0, 325.0],
        ..H2
    },
    Model {
        code: "N6",
        name: "Bambu Lab X2D",
        dual: true,
        nozzle_max: 300,
        size: [256.0, 256.0, 260.0],
        ..H2
    },
    Model {
        code: "N10",
        name: "Bambu Lab H3C",
        size: [330.0, 320.0, 325.0],
        ..H2
    },
];

/// A model by its code. Early H2C printers call themselves `O1C`.
pub fn find(code: &str) -> Option<&'static Model> {
    let code = match code.trim() {
        "O1C" => "O1C2",
        "3DPrinter-X1-Carbon" => "BL-P001",
        "3DPrinter-X1" => "BL-P002",
        other => other,
    };
    MODELS.iter().find(|m| m.code == code)
}

/// The model by how its serial number begins, for the ones this is known of.
/// Used when the address was typed and the printer did not say its model.
pub fn of_serial(serial: &str) -> Option<&'static Model> {
    find(match serial.get(..3)? {
        "00M" => "BL-P001",
        "00W" => "BL-P002",
        "03W" => "C13",
        "01S" => "C11",
        "01P" => "C12",
        "22E" => "N7",
        "030" => "N1",
        "039" => "N2S",
        "093" => "O1S",
        "094" => "O1D",
        "239" => "O1E",
        "31B" => "O1C2",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The table and the profiles must name the same printers.
    #[test]
    fn every_profile_has_a_model() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../resources/profiles/bambu-lab/printers.json"
        );
        let all: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for p in all["models"].as_array().unwrap() {
            let code = p["modelId"].as_str().unwrap();
            let m = find(code).unwrap_or_else(|| panic!("no model for {code}"));
            assert_eq!(m.name, p["model"].as_str().unwrap());
        }
        assert_eq!(MODELS.len(), all["models"].as_array().unwrap().len());
    }
}
