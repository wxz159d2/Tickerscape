use serde::{Deserialize, Serialize};

/// Current `layers.json` version.
pub const PACK_VERSION: u32 = 0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LayerPack {
    pub version: u32,
    pub canvas: Canvas,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
    /// Back to front.
    pub layers: Vec<Layer>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Canvas {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Source {
    pub tool: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub id: String,
    pub file: String,
    pub role: Role,
    pub depth: f32,
    pub pivot: [f32; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variants: Option<Variants>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend: Option<Blend>,
    #[serde(default)]
    pub motions: Vec<Motion>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Variants {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub up: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub down: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Background,
    Far,
    Mid,
    Subject,
    Near,
    Fx,
}

impl Role {
    pub const ALL: [Role; 6] = [
        Role::Background,
        Role::Far,
        Role::Mid,
        Role::Subject,
        Role::Near,
        Role::Fx,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Role::Background => "background",
            Role::Far => "far",
            Role::Mid => "mid",
            Role::Subject => "subject",
            Role::Near => "near",
            Role::Fx => "fx",
        }
    }

    /// File name prefix from the contract, e.g. `20-mid`.
    pub fn prefix(self) -> &'static str {
        match self {
            Role::Background => "00-background",
            Role::Far => "10-far",
            Role::Mid => "20-mid",
            Role::Subject => "30-subject",
            Role::Near => "40-near",
            Role::Fx => "50-fx",
        }
    }

    pub fn default_depth(self) -> f32 {
        match self {
            Role::Background => 0.0,
            Role::Far => 0.2,
            Role::Mid => 0.45,
            Role::Subject => 0.65,
            Role::Near => 0.9,
            Role::Fx => 1.0,
        }
    }

    /// Ground-anchored things sway from the bottom; the rest from the centre.
    pub fn default_pivot(self) -> [f32; 2] {
        match self {
            Role::Mid | Role::Subject | Role::Near => [0.5, 1.0],
            _ => [0.5, 0.5],
        }
    }

    pub fn default_blend(self) -> Option<Blend> {
        match self {
            Role::Fx => Some(Blend::Screen),
            _ => None,
        }
    }

    pub fn default_motions(self, has_weight: bool) -> Vec<Motion> {
        let m = |kind, amplitude, period_s, drive| Motion {
            kind,
            amplitude,
            period_s,
            drive: Some(drive),
        };
        let mut v = match self {
            Role::Background => vec![],
            Role::Far => vec![m(MotionKind::Drift, 0.1, 120.0, Param::Wind)],
            Role::Mid => vec![m(MotionKind::Sway, 0.15, 8.0, Param::Wind)],
            Role::Subject => vec![m(MotionKind::Breathe, 0.2, 5.0, Param::Energy)],
            Role::Near => vec![m(MotionKind::Sway, 0.3, 6.0, Param::Wind)],
            Role::Fx => vec![
                m(MotionKind::Drift, 0.3, 40.0, Param::Weather),
                m(MotionKind::Flicker, 0.2, 3.0, Param::Light),
            ],
        };
        if has_weight {
            v.push(m(MotionKind::MeshWave, 0.3, 4.0, Param::Wind));
        }
        v
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Blend {
    Normal,
    Screen,
    Multiply,
    Add,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Motion {
    #[serde(rename = "type")]
    pub kind: MotionKind,
    pub amplitude: f32,
    pub period_s: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drive: Option<Param>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MotionKind {
    Sway,
    Breathe,
    Float,
    Drift,
    Flicker,
    MeshWave,
}

/// Visual parameters declared by the built-in `layered-scene` theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Param {
    Energy,
    Mood,
    Wind,
    Light,
    Weather,
    Calm,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_matches_contract_names() {
        let layer = Layer {
            id: "30-subject".into(),
            file: "30-subject.png".into(),
            role: Role::Subject,
            depth: 0.65,
            pivot: [0.5, 1.0],
            variants: Some(Variants {
                up: Some("30-subject.up.png".into()),
                down: None,
            }),
            weight: Some("30-subject.weight.png".into()),
            blend: None,
            motions: Role::Subject.default_motions(true),
        };
        let v = serde_json::to_value(&layer).unwrap();
        assert_eq!(v["role"], "subject");
        assert_eq!(v["motions"][0]["type"], "breathe");
        assert_eq!(v["motions"][0]["period_s"], 5.0);
        assert_eq!(v["motions"][1]["type"], "mesh-wave");
        assert_eq!(v["motions"][1]["drive"], "wind");
        assert!(v.get("blend").is_none());
        assert!(v["variants"].get("down").is_none());
        let back: Layer = serde_json::from_value(v).unwrap();
        assert_eq!(back, layer);
    }
}
