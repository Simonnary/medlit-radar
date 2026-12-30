export class AppError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'AppError';
    this.code = options.code || 'BAD_REQUEST';
    this.statusCode = options.statusCode || 400;
    if (options.cause) this.cause = options.cause;
  }
}
