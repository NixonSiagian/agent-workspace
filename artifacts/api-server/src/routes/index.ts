import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import agentsRouter from "./agents.js";
import tasksRouter from "./tasks.js";
import worldRouter from "./world.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(agentsRouter);
router.use(tasksRouter);
router.use(worldRouter);

export default router;
