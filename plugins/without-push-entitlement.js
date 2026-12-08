// The app only schedules LOCAL notifications (src/lib/notifications.ts), which
// need no entitlement. expo-notifications still adds `aps-environment` (remote
// push), and the App Store profile for ar.quecomo.app has no Push capability,
// so signing fails. Drop it until we actually send remote pushes; then enable
// Push Notifications on the App ID, regenerate the profile and remove this.
// Listed before expo-notifications in app.json: mods run in reverse order.
const { withEntitlementsPlist } = require("expo/config-plugins");

module.exports = function withoutPushEntitlement(config) {
  return withEntitlementsPlist(config, (c) => {
    delete c.modResults["aps-environment"];
    return c;
  });
};
