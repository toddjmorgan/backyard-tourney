# mobile

## Push notifications

`app.json` includes the `expo-notifications` config plugin and an
`extra.eas.projectId` placeholder (`REPLACE_WITH_REAL_EAS_PROJECT_ID`).
`Notifications.getExpoPushTokenAsync()` needs a real EAS project id to
return a token on a real device — this can't be filled in without an actual
Expo/EAS account, so replace the placeholder with the project's real id
(via `eas init` or the Expo dashboard) before push will work outside of
tests/mocks.

Push registration (`src/push/registerForPush.js`) is treated as best-effort
everywhere it's called (`JoinEventScreen.js`, `AdminLoginScreen.js`) — a
denied permission or a thrown error (e.g. from a missing/placeholder
projectId) falls back to `null` and never blocks joining an event or
logging in.
