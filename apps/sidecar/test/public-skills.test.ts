import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vite-plus/test";
import { copyPublicSkills } from "../scripts/public-skills";

const root = mkdtempSync(join(tmpdir(), "agentdesk-public-skills-"));
const skillsDir = join(root, "skills");

function writeSkill(name: string): void {
  const dir = join(skillsDir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: test skill\n---\nTest instructions`,
  );
}

for (const name of [
  "bt-deploy",
  "project-triage",
  "qa-regression",
  "reach-research",
  "repo-walkthrough",
  "tech-explain",
  "personal-skill",
]) {
  writeSkill(name);
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

it("公开构建只复制公开技能，不复制私有包和环境文件", () => {
  writeFileSync(join(skillsDir, ".env"), "PRIVATE_CONFIG=local\n");
  const privateDir = join(skillsDir, "personal-skill", "decrypted");
  mkdirSync(privateDir);
  writeFileSync(join(privateDir, "contact.db"), "private data");
  const destination = join(root, "public-skills");
  copyPublicSkills(skillsDir, destination);
  expect(readdirSync(destination).sort()).toEqual([
    "bt-deploy",
    "project-triage",
    "qa-regression",
    "reach-research",
    "repo-walkthrough",
    "tech-explain",
  ]);
});
