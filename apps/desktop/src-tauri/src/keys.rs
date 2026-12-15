//! User API keys in the operating system's keychain (decision 0012): Windows
//! Credential Manager or the macOS keychain. The UI can save, test and remove
//! a key but never read it back.

use keyring::{Entry, Error};
use tickerscape_provider::Secret;

/// Returned to the UI, which translates it.
const UNAVAILABLE: &str = "keychain_unavailable";

/// Keys of one app installation. The account name is the provider id.
#[derive(Debug, Clone)]
pub struct Keys {
    service: String,
}

impl Keys {
    pub fn new(service: &str) -> Self {
        Self {
            service: service.into(),
        }
    }

    pub async fn save(&self, provider: &str, key: Secret) -> Result<(), String> {
        self.with_entry(provider, move |entry| entry.set_password(key.expose()))
            .await
    }

    /// The saved key, if any.
    pub async fn load(&self, provider: &str) -> Result<Option<Secret>, String> {
        self.with_entry(provider, |entry| match entry.get_password() {
            Ok(key) => Ok(Some(Secret::new(key))),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e),
        })
        .await
    }

    /// Removing a key that was never saved is fine.
    pub async fn remove(&self, provider: &str) -> Result<(), String> {
        self.with_entry(provider, |entry| match entry.delete_credential() {
            Err(Error::NoEntry) => Ok(()),
            other => other,
        })
        .await
    }

    /// Keychain calls can block, for example while macOS asks for permission.
    async fn with_entry<T: Send + 'static>(
        &self,
        provider: &str,
        action: impl FnOnce(Entry) -> Result<T, Error> + Send + 'static,
    ) -> Result<T, String> {
        let (service, account) = (self.service.clone(), provider.to_string());
        let done = tokio::task::spawn_blocking(move || {
            Entry::new(&service, &account)
                .and_then(action)
                .map_err(|e| describe(&e))
        })
        .await
        .unwrap_or(Err("the keychain call did not finish"));
        done.map_err(|reason| {
            tracing::warn!("keychain error for {provider}: {reason}");
            UNAVAILABLE.to_string()
        })
    }
}

/// Fixed texts only: some keyring errors carry the stored bytes.
fn describe(error: &Error) -> &'static str {
    match error {
        Error::NoStorageAccess(_) => "access denied or keychain locked",
        Error::PlatformFailure(_) => "operating system error",
        Error::TooLong(..) => "key too long",
        Error::BadEncoding(_) | Error::BadDataFormat(..) => "stored key is unreadable",
        _ => "unexpected keychain error",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Run by hand: `cargo test -p tickerscape -- --ignored keychain`.
    #[tokio::test]
    #[ignore = "writes to the real system keychain"]
    async fn keychain_round_trip() {
        let keys = Keys::new("Tickerscape (automated test)");
        let provider = format!("test-{}", std::process::id());
        assert_eq!(keys.load(&provider).await.unwrap(), None);
        keys.save(&provider, Secret::new("first-value"))
            .await
            .unwrap();
        keys.save(&provider, Secret::new("second-value"))
            .await
            .unwrap();
        let loaded = keys.load(&provider).await.unwrap();
        keys.remove(&provider).await.unwrap();
        assert_eq!(loaded, Some(Secret::new("second-value")));
        assert_eq!(keys.load(&provider).await.unwrap(), None);
        keys.remove(&provider).await.unwrap();
    }

    #[test]
    fn error_texts_never_contain_the_key() {
        let error = Error::BadEncoding(b"my-secret-key".to_vec());
        assert_eq!(describe(&error), "stored key is unreadable");
    }
}
