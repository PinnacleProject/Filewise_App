// Express 4 doesn't forward a rejected promise from an async handler to error middleware
// on its own — wrap every route handler with this so a thrown/rejected error becomes a
// clean JSON 500 (via the error middleware in server.js) instead of a hung request.
module.exports = function asyncHandler(fn) {
  return function (req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
