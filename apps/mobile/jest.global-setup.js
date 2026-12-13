// Order days are Peru calendar days, and the TZ set inside a test file never reaches Node under Jest, so the suites run in Lima time from here.
module.exports = () => {
  process.env.TZ = "America/Lima";
};
