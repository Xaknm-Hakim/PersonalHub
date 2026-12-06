import type {
  GoogleCalendarGateway,
  GoogleEventProjection
} from "@/services/integrations/google/sync";

/** In-memory Google Calendar double. It never makes a network request. */
export class FakeGoogleCalendar implements GoogleCalendarGateway {
  calendars = new Map<string, string>();
  events = new Map<string, GoogleEventProjection>();
  requests = 0;
  inserts = 0;
  failUpserts = 0;
  /** Applies the write in Google, then fails, like a lost provider response. */
  failAfterUpsert = 0;
  beforeUpsert?: () => Promise<void>;

  async createCalendar(_summary: string, managementMarker: string) {
    this.requests += 1;
    const id = `calendar-${this.calendars.size + 1}`;
    this.calendars.set(id, managementMarker);
    return id;
  }
  async findManagedCalendars(managementMarker: string) {
    this.requests += 1;
    return [...this.calendars]
      .filter(([, marker]) => marker === managementMarker)
      .map(([id]) => id);
  }
  async calendarExists(id: string) {
    this.requests += 1;
    return this.calendars.has(id);
  }
  async upsertEvent(
    _calendarId: string,
    eventId: string,
    projection: GoogleEventProjection
  ) {
    this.requests += 1;
    await this.beforeUpsert?.();
    if (this.failUpserts > 0) {
      this.failUpserts -= 1;
      throw new Error("temporary Google failure");
    }
    if (!this.events.has(eventId)) this.inserts += 1;
    this.events.set(eventId, projection);
    if (this.failAfterUpsert > 0) {
      this.failAfterUpsert -= 1;
      throw new Error("response lost after Google applied the write");
    }
    return eventId;
  }
  async deleteEvent(_calendarId: string, eventId: string) {
    this.requests += 1;
    this.events.delete(eventId);
  }
  eventFor(localEntityId: string) {
    return [...this.events.values()].find(
      (event) => event.localEntityId === localEntityId
    );
  }
}
