import assert from "node:assert/strict";
import { test } from "node:test";
import { toolLabel } from "../src/interactive/tool-label.js";

test("skills.load displays a localized action and preserves the skill name", () => {
  const label = toolLabel("skills.load", { name: "bt-deploy" }, "zh-CN");
  assert.equal(label.action, "加载技能");
  assert.equal(label.target, "bt-deploy");
});

test("tool actions use the requested locale", () => {
  assert.equal(toolLabel("skills.load", {}, "en").action, "Load skill");
  assert.equal(toolLabel("skills.load", {}, "zh-CN").action, "加载技能");
});

test("unmapped tool names fall back to localized copy without exposing the tool ID", () => {
  assert.equal(toolLabel("some.unmapped_tool", {}, "zh-CN").action, "处理");
  assert.equal(toolLabel("some.unmapped_tool", {}, "en").action, "Working");
});

test("tool names without a namespace remain visible", () => {
  const label = toolLabel("ping", {});
  assert.equal(label.action, "ping");
  assert.equal(toolLabel("constructor", {}).action, "constructor");
});
