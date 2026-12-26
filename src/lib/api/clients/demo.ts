import type { DemoInfo, DemoSeedResult } from "../../demoStarter";
import { invoke } from "../core";

/** NF-12 新手三分钟样片：纯本地种子数据，每次载入新建项目、不覆盖既有项目 */
export const demo = {
  demoProjectSeed: (withAxis = false) =>
    invoke<DemoSeedResult>("demo_project_seed", { with_axis: withAxis }),
  demoProjectInfo: () => invoke<DemoInfo>("demo_project_info"),
};
