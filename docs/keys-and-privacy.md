# Keys and privacy

BYOK provider keys, and the Firecrawl key, are managed in the browser. PolyChat does not store the vault or its
passphrase on the server. The vault is persisted in IndexedDB through Dexie and is
scoped to the signed-in Clerk account, or to an anonymous browser workspace when you use
PolyChat without signing in.

### Where your key goes

Your key is kept only in your browser and never reaches PolyChat's servers, whether you
are signed in or not:

- Chat, image, and video requests, plus model lists, go from the browser straight to the
  provider's own API using your key. Video requests are only allowed to reach OpenRouter's
  video API.
- The server has no route that accepts a provider key. It serves only the shared hosted
  models, using PolyChat's own Gemini and OpenRouter keys.
- Web searches, picture searches and page reads with Firecrawl go from the browser straight to Firecrawl using
  your Firecrawl key.
- A key added with **Use without saving** lives only in memory and is gone when you reload
  or close the tab. A saved key is stored encrypted in the vault described below.
- For Ollama, the stored value is your server address. Prompts go only to that server, so
  with a local Ollama your prompts never leave your machine.

The provider you choose still receives your prompts and bills your key as usual.

Free models run on PolyChat's keys, through PolyChat's server. Their providers may review what
you send and use it to improve their products, so don't share private information with them. The
app says so above the message box while a free model is picked. Memories go to them only if you
turn on **Also with free models** under **Settings > General**. That covers OpenRouter's free models
on your own key too: its free router, models whose id ends in `:free`, and any it lists at no cost.
If the price of an OpenRouter model can't be checked, your memories stay out.

### Vault encryption

The vault uses envelope encryption:

1. Provider and tool keys are encrypted with a randomly generated AES-GCM vault key.
2. The vault key is wrapped once for each way to unlock:
   - each passkey, with a key derived (HKDF-SHA-256) from that passkey's WebAuthn PRF
     output, and
   - the optional backup passphrase, with a key derived using PBKDF2-SHA-256 with 600,000
     iterations.

A vault always keeps at least one of these, and you can add or remove passkeys and the
backup passphrase in Settings. Saving with a passkey needs HTTPS, user verification, and a
discoverable passkey on the current hostname. Each passkey gets its own random user
handle, so setting one up on another device or browser never replaces an existing one.

Passkey and passphrase unlock are separate paths: unlocking with a passphrase never starts
a passkey prompt. Nothing is unlocked on page load and the app stays usable while keys are
locked. The first action that needs a saved key, such as sending a message, opens the
passkey prompt, and the unlock dialog appears only if that does not work.

A correct passphrase unlocks as you type it, shortly after the last key press. The check runs
in the browser and sends nothing. A wrong passphrase is reported only when you press Enter or
the unlock button, and a field that a password manager filled by itself waits for that too.

After a successful unlock, the vault stays available for the browser tab, including
file-picker transitions and reloads. PolyChat stores a tab-scoped copy of the vault key in
`sessionStorage` so it can reopen the encrypted IndexedDB vault after a reload; provider
keys remain encrypted at rest. The session record is cleared by **Lock**, when the active
account changes, or when the saved keys are removed. Browsers that restore sessions after a
restart can also restore `sessionStorage`, so lock the vault on a shared computer. Anyone
with access to the still-open browser tab can use the unlocked keys.

In an installed PWA, the app window acts like a browser tab for this purpose. Reloading
the PWA keeps the session unlock, while closing the PWA window clears it. Mobile operating
systems may terminate or restore PWA processes in the background, so a later relaunch may
require unlocking again if the browser ends the underlying page session.

#### Which passkeys can lock keys

A passkey can lock keys only if its passkey manager supports the WebAuthn PRF extension,
which turns the passkey into a local encryption secret. Browsers report PRF support for
themselves, not for the passkey manager, so PolyChat checks the actual result when a
passkey is set up:

- iCloud Keychain, Google Password Manager, Windows Hello on current Windows 11, 1Password,
  Proton Pass, and recent YubiKeys return PRF and work.
- Some managers, such as Samsung Pass, return PRF only when signing in. Setup then asks for
  one more tap to finish.
- Bitwarden, Dashlane, NordPass, and KeePassXC do not return PRF. Setup says the provider
  isn't supported yet, suggests the device's own passkey or a passphrase, and asks the
  manager to hide the unused passkey (Bitwarden ignores this, so it stays until deleted). In
  Bitwarden's prompt, "Use your device or hardware key" > "Always for this site" hands
  PolyChat passkeys to the device. A manager on this list that starts reporting PRF is
  accepted.

Losing every passkey and the backup passphrase makes the saved keys unrecoverable by design.
They can be removed and added again from the provider or Firecrawl.
