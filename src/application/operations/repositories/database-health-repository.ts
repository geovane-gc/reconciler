export abstract class DatabaseHealthRepository {
  abstract ping(): Promise<void>
}
