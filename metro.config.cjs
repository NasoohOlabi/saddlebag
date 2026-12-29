const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
if (process.env.SADDLEBAG_LOW_MEMORY === "1") config.maxWorkers = 1;
module.exports = config;
