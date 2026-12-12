import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);

function read(file) {
  return readFileSync(new URL(file, root), "utf8");
}

const common = {
  orchestrator: "max",
  software_developer: "max",
  product_owner: "xhigh",
  ux_designer: "xhigh",
  code_reviewer: "xhigh",
  documentation_writer: "high",
};

test("OpenCode uses priority with the intended reasoning for all roles", () => {
  const config = JSON.parse(read("opencode.json"));
  const model = config.providers.openai.models["gpt-6.3-astra"];
  const roles = { ...common, developer_assistant: "max" };
  const path = ".opencode/agents/";

  assert.equal(config.default_agent, "orchestrator");
  assert.equal(model.settings.serviceTier, "priority");
  assert.equal(model.capabilities.reasoning.supported, true);
  assert.deepEqual(
    readdirSync(new URL(path, root))
      .filter((file) => file.endsWith(".md"))
      .sort(),
    Object.keys(roles)
      .map((role) => role + ".md")
      .sort(),
  );
  for (const [role, effort] of Object.entries(roles)) {
    const profile = read(path + role + ".md").split(/\r?\n---\r?\n/)[0];

    assert.ok(model.capabilities.reasoning.effort.includes(effort));
    assert.equal(
      profile.match(/^model: (.+)$/m)?.[1],
      "openai/gpt-6.3-astra#" + effort,
      role,
    );
  }
});

test("Codex keeps its Tech Lead and all profiles inherit project priority", () => {
  const top = read(".codex/config.toml").split(/^\s*\[/m)[0];
  const roles = { ...common, tech_lead: "xhigh" };

  assert.match(top, /^service_tier\s*=\s*"priority"\s*$/m);
  for (const [role, effort] of Object.entries(roles)) {
    const file = ".codex/agents/" + role.replaceAll("_", "-") + ".toml";
    const profile = read(file);

    assert.match(profile, /^model\s*=\s*"gpt-6\.3-astra"\s*$/m);
    assert.equal(
      profile.match(/^model_reasoning_effort\s*=\s*"(\w+)"/m)?.[1],
      effort,
      role,
    );
    assert.doesNotMatch(profile, /^service_tier\s*=/m);
  }
});
