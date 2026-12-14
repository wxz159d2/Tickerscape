use crate::Role;

/// What a file in an imported folder is, judged from its name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileKind {
    /// `20-mid-a.png`
    Layer { id: String, role: Role },
    /// `00-background.up.png` / `.down.png`
    Variant { id: String, up: bool },
    /// `30-subject.weight.png`
    Weight { id: String },
}

/// Classifies a file name per docs/contracts/layer-pack.md §1.
///
/// Accepts `NN-<role>[-suffix][.up|.down|.weight].png`, case-insensitive.
/// The two-digit number orders layers; the role word decides the role.
pub fn classify(file_name: &str) -> Option<FileKind> {
    let lower = file_name.to_ascii_lowercase();
    let stem = lower.strip_suffix(".png")?;
    let (id, tag) = match stem.rsplit_once('.') {
        Some((id, tag)) => (id, Some(tag)),
        None => (stem, None),
    };
    let role = role_of(id)?;
    let id = id.to_string();
    match tag {
        None => Some(FileKind::Layer { id, role }),
        Some("up") => Some(FileKind::Variant { id, up: true }),
        Some("down") => Some(FileKind::Variant { id, up: false }),
        Some("weight") => Some(FileKind::Weight { id }),
        Some(_) => None,
    }
}

fn role_of(id: &str) -> Option<Role> {
    let (num, rest) = id.split_once('-')?;
    if num.len() != 2 || !num.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (word, suffix) = match rest.split_once('-') {
        Some((w, s)) => (w, Some(s)),
        None => (rest, None),
    };
    if let Some(s) = suffix {
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return None;
        }
    }
    Role::ALL.into_iter().find(|r| r.name() == word)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_contract_names() {
        assert_eq!(
            classify("00-background.png"),
            Some(FileKind::Layer {
                id: "00-background".into(),
                role: Role::Background
            })
        );
        assert_eq!(
            classify("20-Mid-A.PNG"),
            Some(FileKind::Layer {
                id: "20-mid-a".into(),
                role: Role::Mid
            })
        );
        assert_eq!(
            classify("00-background.down.png"),
            Some(FileKind::Variant {
                id: "00-background".into(),
                up: false
            })
        );
        assert_eq!(
            classify("30-subject.weight.png"),
            Some(FileKind::Weight {
                id: "30-subject".into()
            })
        );
    }

    #[test]
    fn rejects_other_names() {
        for name in [
            "photo.png",
            "background.png",
            "1-far.png",
            "20-trees.png",
            "20-mid-.png",
            "20-mid.jpg",
            "20-mid.left.png",
        ] {
            assert_eq!(classify(name), None, "{name}");
        }
    }
}
