"use strict";
// Keep the unmodified candidate's HTTP listener on loopback inside this runner.
const { Server } = require("node:http");
const listen = Server.prototype.listen;
Server.prototype.listen = function (port, ready) {
  if (process.env.NODE_ENV !== "test" || process.env.MOCK_PAYMENTS !== "true" ||
      String(port) !== "3001" || typeof ready !== "function") {
    throw Error("Unexpected test listener configuration");
  }
  return listen.call(this, Number(port), "127.0.0.1", ready);
};
