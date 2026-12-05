import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamRoomRepositoryLimit,
  teamRepositories,
  teamRepositoryKey,
  type TeamRepositoryInput,
  type TeamRoom,
} from "@agentdesk/shared";
import legacyErrors from "./team-repositories-legacy-errors.json";

export function bindTeamRepository(room: TeamRoom, input: TeamRepositoryInput) {
  const repositories = teamRepositories(room);
  if (repositories.length >= TeamRoomRepositoryLimit) {
    throw new AppError(ErrorCode.Conflict, legacyErrors.limit);
  }
  const key = teamRepositoryKey(input.repository);
  if (repositories.some(({ repository }) => teamRepositoryKey(repository) === key)) {
    throw new AppError(ErrorCode.Conflict, legacyErrors.duplicate);
  }
  const binding = { ...input, id: randomUUID() };
  (room.additionalRepositories ??= []).push(binding);
  return binding;
}
