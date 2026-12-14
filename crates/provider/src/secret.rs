use std::fmt;

/// An API key or secret. `Debug` and `Display` only ever show a masked form,
/// so a key cannot leak through logs or error messages by accident.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// The raw value. Call only where the key is sent to its provider.
    pub fn expose(&self) -> &str {
        &self.0
    }

    /// `fh_****a91c` style: keeps a short prefix up to `_` and the last 4 chars.
    pub fn masked(&self) -> String {
        let chars: Vec<char> = self.0.chars().collect();
        if chars.len() < 12 {
            return "****".to_string();
        }
        let prefix: String = match self.0.find('_') {
            Some(i) if i <= 4 => self.0[..=i].to_string(),
            _ => String::new(),
        };
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("{prefix}****{tail}")
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Secret({})", self.masked())
    }
}

impl fmt::Display for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.masked())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_keys() {
        let s = Secret::new("fh_1234567890abcdefa91c");
        assert_eq!(s.masked(), "fh_****a91c");
        assert_eq!(format!("{s:?}"), "Secret(fh_****a91c)");
        assert!(!format!("{s}").contains("1234"));
        assert_eq!(Secret::new("cq8a7s6d5f4g3h2j").masked(), "****3h2j");
        assert_eq!(Secret::new("short").masked(), "****");
    }
}
