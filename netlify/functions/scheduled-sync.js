const { runFullSync } = require("./sync-trendyol");

exports.handler = async () => {
  const summary = await runFullSync();
  console.log("Scheduled 15-min Trendyol sync completed:", summary);
  return { statusCode: 200 };
};
