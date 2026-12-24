"use strict";
// Keep the unmodified candidate's HTTP listener on loopback inside this runner.
const { Server } = require("node:http");
const listen = Server.prototype.listen;
Server.prototype.listen = function (port, ready) {
  const mock = process.env.MOCK_PAYMENTS === "true" && !process.env.STRIPE_SECRET_KEY;
  const sandbox = process.env.MOCK_PAYMENTS === "false" &&
    /^(sk|rk)_test_[a-zA-Z0-9]+$/.test(process.env.STRIPE_SECRET_KEY || "");
  if (process.env.NODE_ENV !== "test" || !(mock || sandbox) ||
      String(port) !== "3001" || typeof ready !== "function") {
    throw Error("Unexpected test listener configuration");
  }
  return listen.call(this, Number(port), "127.0.0.1", ready);
};
