export class RunInProgressError extends Error {
  constructor() {
    super('another run of these two sources is in progress')
  }
}
