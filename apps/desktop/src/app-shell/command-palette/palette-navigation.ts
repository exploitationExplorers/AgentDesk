import {
  FolderGit2,
  HardDrive,
  House,
  MessageSquarePlus,
  Newspaper,
  PanelsTopLeft,
  Repeat2,
  Rocket,
  Settings,
  Sparkles,
  UsersRound,
  Workflow,
} from "lucide-react";

export const paletteNavigation = [
  { to: "/welcome", labelKey: "navigation.home", icon: House },
  { to: "/collaboration", labelKey: "palette.collaboration", icon: UsersRound, search: {} },
  { to: "/", labelKey: "palette.newChat", icon: MessageSquarePlus, search: {} },
  { to: "/session-hub", labelKey: "navigation.sessions", icon: PanelsTopLeft },
  { to: "/projects", labelKey: "palette.projects", icon: FolderGit2 },
  { to: "/deploy", labelKey: "palette.deploy", icon: Rocket },
  { to: "/feed", labelKey: "palette.feed", icon: Newspaper },
  { to: "/workflows", labelKey: "navigation.workflows", icon: Workflow },
  { to: "/automations", labelKey: "navigation.automations", icon: Repeat2 },
  { to: "/skills", labelKey: "navigation.skills", icon: Sparkles },
  { to: "/disk", labelKey: "palette.disk", icon: HardDrive },
  { to: "/settings", labelKey: "navigation.settings", icon: Settings },
] as const;
