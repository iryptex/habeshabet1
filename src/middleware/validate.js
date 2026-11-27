'use strict';
const { AppError } = require('../lib/errors');

/** validate(zodSchema, 'body' | 'query' | 'params') -> puts the cleaned data on req.valid */
const validate = (schema, where = 'body') => (req, res, next) => {
  const r = schema.safeParse(req[where]);
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return next(new AppError(400, 'VALIDATION', issues[0].message, issues));
  }
  req.valid = r.data;
  next();
};
module.exports = { validate };
