import * as SecureStore from "expo-secure-store";
import { z } from "zod";
import { teamOrigin, type TeamConnection } from "./team-client";

const catalogKey = "agentdesk.team.connections.v1";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const connectionKey = z.string().uuid();
const catalogSchema = connectionKey.array().max(20);
const connectionSchema = z.object({
  origin: z.string(),
  token: z.string().min(1),
  roomId: z.string().min(1),
  memberId: connectionKey,
  roomName: z.string().min(1),
  deviceId: z.uuid().optional(),
});

function storageKey(memberId: string): string {
  return `${catalogKey}.${connectionKey.parse(memberId)}`;
}

async function readCatalog(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(catalogKey, options);
  return catalogSchema.parse(JSON.parse(raw ?? "[]"));
}

export async function readConnections(): Promise<TeamConnection[]> {
  const ids = await readCatalog();
  const connections = await Promise.all(
    ids.map(async (id) => {
      const raw = await SecureStore.getItemAsync(storageKey(id), options);
      if (!raw) return null;
      const connection = connectionSchema.parse(JSON.parse(raw));
      if (connection.memberId !== id) return null;
      return { ...connection, origin: teamOrigin(connection.origin) };
    }),
  );
  return connections.filter((connection) => connection !== null);
}

export const teamConnectionLimit = 20;

export async function saveConnection(connection: TeamConnection): Promise<void> {
  const { memberId } = connectionSchema.parse(connection);
  const ids = await readCatalog();
  const next = catalogSchema.parse([memberId, ...ids.filter((id) => id !== memberId)]);
  // Index first so a failed save remains discoverable and never leaves an unlisted credential.
  await SecureStore.setItemAsync(catalogKey, JSON.stringify(next), options);
  try {
    await SecureStore.setItemAsync(storageKey(memberId), JSON.stringify(connection), options);
  } catch (error) {
    await SecureStore.setItemAsync(catalogKey, JSON.stringify(ids), options);
    throw error;
  }
}

export async function removeConnection(memberId: string): Promise<void> {
  await SecureStore.deleteItemAsync(storageKey(memberId), options);
  const ids = await readCatalog();
  await SecureStore.setItemAsync(
    catalogKey,
    JSON.stringify(ids.filter((id) => id !== memberId)),
    options,
  );
}
