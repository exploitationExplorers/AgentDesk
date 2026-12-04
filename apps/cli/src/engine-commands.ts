import type { CliValues } from "./args.js";
import { cliTranslation } from "./i18n/i18n.js";
import { serviceStatus, startService, stopService } from "./lifecycle.js";
import { createUi, nextCommand } from "./ui.js";

export async function startEngine(
  home: string,
  workerPath: string,
  version: string,
  values: CliValues,
  restart: boolean,
) {
  const { catalog } = cliTranslation("local-engine");
  const ui = createUi({ stream: process.stdout });
  let port = values.port === undefined ? undefined : Number(values.port);
  if (restart) {
    const old = await serviceStatus(home);
    port ??= old.state?.port || undefined;
    await stopService(home);
  }
  const start = () => startService(home, { workerPath, port, foreground: values.foreground });
  const result = values.foreground
    ? await start()
    : await createUi().task(catalog.startingEngine, start);
  if (result.status === "running") {
    const { catalog: setup, translate } = cliTranslation("model-setup");
    ui.header(cliTranslation("command-line").catalog.workbenchTitle, version);
    ui.success(result.existing ? catalog.alreadyRunning : catalog.serviceStarted);
    ui.card(catalog.localInstance, [
      [catalog.service, `http://127.0.0.1:${result.state.port}`],
      [catalog.process, `PID ${result.state.pid}`],
      [catalog.data, home],
    ]);
    ui.note(
      cliTranslation("diagnostics").translate("configureModels", {
        command: nextCommand("init", home),
      }),
    );
    ui.note(translate("startChat", { command: nextCommand(setup.chatExample, home) }));
    ui.note(translate("browserWorkbench", { command: nextCommand("web", home) }));
    ui.outro(catalog.engineReady);
  }
}

export async function stopEngine(home: string) {
  const { catalog } = cliTranslation("local-engine");
  const ui = createUi({ stream: process.stdout });
  const stopped = await createUi().task(catalog.stoppingEngine, () => stopService(home));
  ui.success(stopped ? catalog.serviceStopped : catalog.serviceNotRunning);
}

export async function showEngineStatus(home: string, json: boolean | undefined) {
  const { catalog } = cliTranslation("local-engine");
  const ui = createUi({ stream: process.stdout });
  const result = await serviceStatus(home);
  const output = {
    status: result.status,
    pid: result.state?.pid,
    port: result.state?.port,
    mode: result.state?.mode,
    version: result.instance?.version,
    home,
  };
  if (json) console.info(JSON.stringify(output, null, 2));
  else {
    ui.card(catalog.instanceStatus, [
      [catalog.status, `${catalog[output.status]} (${output.status})`],
      [catalog.process, output.pid ? `PID ${output.pid}` : "—"],
      [catalog.service, output.port ? `http://127.0.0.1:${output.port}` : "—"],
      [catalog.data, home],
    ]);
    ui.note(nextCommand(result.status === "running" ? "doctor" : "start", home));
    ui.outro(result.status === "running" ? catalog.engineReady : catalog.continueWithCommand);
  }
  if (result.status !== "running") process.exitCode = 1;
}
