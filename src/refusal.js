// Something the engine won't do. The code is for programs, the message is for people.

export class Refusal extends Error {
  /** @param {number} status @param {string} code @param {string} [message] */
  constructor(status, code, message = code) {
    super(message);
    this.name = "Refusal";
    this.status = status;
    this.code = code;
  }
}
