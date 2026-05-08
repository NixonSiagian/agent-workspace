import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import agentsRouter from "./agents.js";
import tasksRouter from "./tasks.js";
import worldRouter from "./world.js";
import workspaceRouter from "./workspace.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(agentsRouter);
router.use(tasksRouter);
router.use(worldRouter);
router.use(workspaceRouter);

export default router;
