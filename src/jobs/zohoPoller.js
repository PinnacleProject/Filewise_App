const cron = require("node-cron");
const zoho = require("../services/zohoMail");

/** Polls Zoho Mail every 10 minutes for new consent-confirmation replies. No-ops
 *  instantly (via runSyncCycle's own check) when nothing is connected, so this is
 *  safe to start even before Zoho has been set up. */
function startZohoPoller() {
  const task = cron.schedule("*/10 * * * *", async () => {
    try {
      const result = await zoho.runSyncCycle();
      if (result.matched) {
        console.log(`Zoho sync: ${result.matched} consent confirmation(s) detected.`);
      }
    } catch (err) {
      console.error("Zoho poller failed:", err.message);
    }
  });
  return task;
}

module.exports = { startZohoPoller };
