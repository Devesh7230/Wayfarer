export type MovementState = 'moving' | 'stopped' | 'paused' | 'offline';
export type RouteProfile = 'driving' | 'foot';
export type ApiProviderId = 'nominatim' | 'osrm' | 'tiles';

export interface LocationPoint {
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  updatedAt: string;
  placeLabel?: string;
}

export interface Destination {
  id: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  addedBy: string;
  addedAt: string;
  arrivedParticipantIds: string[];
}

export interface Participant {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  online: boolean;
  sharingEnabled: boolean;
  movementState: MovementState;
  statusText: string;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  batterySource: 'hardware' | 'manual' | 'unavailable';
  location: LocationPoint | null;
  lastLocation: LocationPoint | null;
  lastSeenAt: string;
  joinedAt: string;
  totalDistanceMeters: number;
}

export interface ChatMessage {
  id: string;
  tripCode: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  type: 'chat' | 'arrival' | 'system';
  createdAt: string;
}

export interface Trip {
  code: string;
  title: string;
  status: 'active' | 'completed';
  routeProfile: RouteProfile;
  createdAt: string;
  endedAt: string | null;
  hostId: string;
  destinations: Destination[];
  participants: Participant[];
  messages: ChatMessage[];
  totalRouteDistanceMeters: number;
  estimatedDurationSeconds: number;
}

export interface ApiProviderQuota {
  id: ApiProviderId;
  name: string;
  provider: string;
  policySummary: string;
  burstLimitMs: number;
  burstCooldownRemainingMs: number;
  minuteUsed: number;
  minuteLimit: number;
  minuteResetsAt: string;
  dailyUsed: number;
  dailyLimit: number;
  dailyResetsAt: string;
  cacheHits: number;
  lastRequestAt: string | null;
  lastStatus: 'ok' | 'rate_limited' | 'error' | 'idle';
}

export interface ApiRequestLogEntry {
  id: string;
  provider: ApiProviderId;
  endpoint: string;
  cached: boolean;
  status: number;
  durationMs: number;
  timestamp: string;
}

export interface QuotaSnapshot {
  providers: ApiProviderQuota[];
  recentLogs: ApiRequestLogEntry[];
  serverTime: string;
}

export interface GeocodeResult {
  placeId: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  type: string;
}

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  legs: {
    distanceMeters: number;
    durationSeconds: number;
  }[];
  cached: boolean;
  quota: QuotaSnapshot;
}
