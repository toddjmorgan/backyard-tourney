// expo-server-sdk@7.1.0 ships as a pure ESM package (`"type": "module"`, no CJS
// build). Real Node can `require()` it fine via native ESM interop, but Jest's
// module system can't parse `import` syntax in node_modules by default, so any
// test that transitively requires push.js without its own jest.mock() call
// (e.g. scoring.test.js, startEvent.test.js, the route tests via app.js) would
// otherwise crash on parse. Jest auto-applies this manual mock to every test —
// no explicit jest.mock('expo-server-sdk') needed — which also conveniently
// keeps unrelated tests from making real push network calls.
const sendPushNotificationsAsync = jest.fn().mockResolvedValue([]);

module.exports = {
  Expo: jest.fn().mockImplementation(() => ({ sendPushNotificationsAsync })),
  __sendPushNotificationsAsync: sendPushNotificationsAsync,
};
