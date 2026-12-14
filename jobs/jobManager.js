const { dbManager } = require("../services/dbManager");

let started = false;
const activeTasks = [];

function startAll(startOtpCleanup) {
  if (started) {
    console.log("[jobManager] Jobs already started — skipping duplicate registration.");
    return;
  }
  started = true;

  try {
    if (typeof startOtpCleanup === "function") {
      startOtpCleanup();
    }
  } catch (err) {
    console.error("[jobManager] Error starting OTP cleanup:", err.message);
  }

  try {
    require("../utils/paymentExpiryJob");
    require("../utils/passDwellJob");
    require("./leaseReminderCron");
    require("./guardAttendanceAutomation").startGuardAttendanceAutomationJob();
    console.log("[jobManager] All background jobs started after DB readiness.");
  } catch (err) {
    console.error("[jobManager] Error starting scheduled jobs:", err.message);
  }
}

function registerTask(task) {
  if (task && typeof task.stop === "function") {
    activeTasks.push(task);
  }
}

function stopAll() {
  for (const task of activeTasks) {
    try {
      task.stop();
    } catch (err) {
      console.error("[jobManager] Error stopping task:", err.message);
    }
  }
  activeTasks.length = 0;
  started = false;
  console.log("[jobManager] Stopped all registered background tasks.");
}

function isDbReady() {
  return dbManager.isReady();
}

module.exports = {
  startAll,
  stopAll,
  registerTask,
  isDbReady,
};
