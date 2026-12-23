// The printer sends everything once and then only what changed, so the
// pieces are kept together here.
let known = {};

const STATES = {
  IDLE: "idle",
  PREPARE: "preparing",
  SLICING: "preparing",
  RUNNING: "printing",
  PAUSE: "paused",
  FINISH: "finished",
  FAILED: "error",
};

const send = (order) => brixell.mqtt.publish("printer", `device/${brixell.settings.serial}/request`, order);
const print = (command, more = {}) => send({ print: { sequence_id: "0", command, ...more } });

function merge(into, change) {
  for (const [key, value] of Object.entries(change)) {
    const both = value && into[key] && typeof value === "object" && typeof into[key] === "object" && !Array.isArray(value);
    if (both) merge(into[key], value);
    else into[key] = value;
  }
}

const heat = (now, target) => (typeof now === "number" ? { now, target } : undefined);

/** The printer's words as the app's. Nothing until the first report. */
function status() {
  if (!known.gcode_state) return undefined;
  const light = known.lights_report?.find((l) => l.node === "chamber_light");
  return {
    state: STATES[known.gcode_state] ?? "idle",
    job: known.subtask_name,
    progress: known.mc_percent,
    remainingSeconds: known.mc_remaining_time === undefined ? undefined : known.mc_remaining_time * 60,
    layer: known.layer_num,
    layers: known.total_layer_num,
    nozzle: heat(known.nozzle_temper, known.nozzle_target_temper),
    bed: heat(known.bed_temper, known.bed_target_temper),
    light: light && light.mode === "on",
    message: known.print_error ? `The printer shows the error ${known.print_error.toString(16).toUpperCase()}` : undefined,
  };
}

brixell.register({
  printer: {
    async connect() {
      known = {};
      await brixell.mqtt.open("printer");
      await send({ pushing: { sequence_id: "0", command: "pushall", version: 1, push_target: 1 } });
    },
    status,
    message({ payload }) {
      const said = JSON.parse(payload);
      if (!said.print) return undefined;
      merge(known, said.print);
      return status();
    },

    async print(job) {
      const now = status()?.state;
      if (now && now !== "idle" && now !== "finished" && now !== "error") throw new Error("the printer is busy");
      await brixell.upload("files", `/${job.fileName}`, job);
      await print("project_file", {
        param: "Metadata/plate_1.gcode",
        url: `file:///sdcard/${job.fileName}`,
        subtask_name: job.name,
        project_id: "0",
        profile_id: "0",
        task_id: "0",
        subtask_id: "0",
        bed_type: "auto",
        bed_leveling: job.options.leveling,
        flow_cali: job.options.flow,
        vibration_cali: false,
        layer_inspect: false,
        timelapse: job.options.timelapse,
        use_ams: job.options.ams,
        // Filament 1 comes from slot 1 of the AMS, and so on.
        ams_mapping: job.options.ams ? job.gramsPerFilament.map((_, i) => i) : [],
      });
    },

    async command(name, value) {
      if (name === "setTemperature") {
        const order = value.part === "bed" ? "M140" : "M104";
        await print("gcode_line", { param: `${order} S${Math.round(value.celsius)}\n` });
      } else if (name === "setLight") {
        await send({
          system: {
            sequence_id: "0",
            command: "ledctrl",
            led_node: "chamber_light",
            led_mode: value ? "on" : "off",
            led_on_time: 500,
            led_off_time: 500,
            loop_times: 0,
            interval_time: 0,
          },
        });
      } else {
        // pause, resume and stop have the same names there.
        await print(name, { param: "" });
      }
      return status();
    },
  },
});
