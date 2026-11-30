/**
 * applyBackendExtras.js
 * Adds optional production-ready JavaScript backend features to scaffolded projects:
 *   - security: Helmet security headers + global error handler middleware + /health endpoint
 *   - jwtAuth:  JWT authentication starter (bcryptjs + jsonwebtoken + authMiddleware + authRoutes)
 *   - zod:      Zod request validation middleware + example schema
 *   - socketio: Real-time Socket.io setup helper
 *   - docker:   Production Dockerfile + .dockerignore
 */

import fs from "node:fs";
import path from "node:path";
import inquirer from "inquirer";
import { installDependencies } from "../installDeps.js";

export async function askBackendExtras(serverType = "express") {
  const choices = [
    {
      name: "🛡️  Security & Error Handling (Helmet + Global Error Handler + /health)",
      value: "security",
      checked: true,
    },
    {
      name: "🔐 JWT Auth Starter (jsonwebtoken + bcryptjs + /api/auth routes)",
      value: "jwtAuth",
      checked: false,
    },
    {
      name: "✅ Request Validation (Zod validation middleware)",
      value: "zod",
      checked: false,
    },
    {
      name: "🐳 Docker Setup (Dockerfile + .dockerignore)",
      value: "docker",
      checked: false,
    },
  ];

  if (serverType !== "graphql-standalone") {
    choices.splice(3, 0, {
      name: "🔌 Real-time WebSockets (Socket.io starter)",
      value: "socketio",
      checked: false,
    });
  }

  const { extras } = await inquirer.prompt([
    {
      type: "checkbox",
      name: "extras",
      message: "✨ Select additional production backend features (optional):",
      choices,
    },
  ]);

  return extras || [];
}

export async function applyBackendExtras(projectPath, extras = [], options = {}) {
  if (!extras || extras.length === 0) return;

  const { serverType = "express" } = options;
  const extraDeps = [];

  if (extras.includes("security")) {
    extraDeps.push("helmet");
    fs.mkdirSync(path.join(projectPath, "middlewares"), { recursive: true });
    fs.writeFileSync(
      path.join(projectPath, "middlewares", "errorHandler.js"),
      `/**
 * Global Express Error Handler & Async Wrapper
 */
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: \`Route not found: \${req.method} \${req.originalUrl}\`,
  });
}

export function errorHandler(err, _req, res, _next) {
  const status = err.statusCode || 500;
  res.status(status).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
}
`,
      "utf8"
    );
  }

  if (extras.includes("jwtAuth")) {
    extraDeps.push("jsonwebtoken", "bcryptjs");
    fs.mkdirSync(path.join(projectPath, "middlewares"), { recursive: true });
    fs.mkdirSync(path.join(projectPath, "routes"), { recursive: true });

    fs.writeFileSync(
      path.join(projectPath, "middlewares", "authMiddleware.js"),
      `import jwt from "jsonwebtoken";

export function verifyToken(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ success: false, message: "Access token required" });
  }

  try {
    const secret = process.env.JWT_SECRET || "dev-secret-change-me";
    req.user = jwt.verify(token, secret);
    next();
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
}
`,
      "utf8"
    );

    fs.writeFileSync(
      path.join(projectPath, "routes", "authRoutes.js"),
      `import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { verifyToken } from "../middlewares/authMiddleware.js";

const router = Router();
const demoUsers = new Map(); // Replace with your Database Model in production

router.post("/register", async (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ success: false, message: "Email and password required" });
  }
  if (demoUsers.has(email)) {
    return res.status(409).json({ success: false, message: "User already exists" });
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const user = { id: Date.now().toString(), email, name: name || "User", passwordHash };
  demoUsers.set(email, user);
  return res.status(201).json({ success: true, user: { id: user.id, email: user.email, name: user.name } });
});

router.post("/login", async (req, res) => {
  const { email, password } = req.body || {};
  const user = demoUsers.get(email);
  if (!user || !(await bcrypt.compare(password || "", user.passwordHash))) {
    return res.status(401).json({ success: false, message: "Invalid credentials" });
  }
  const token = jwt.sign(
    { id: user.id, email: user.email },
    process.env.JWT_SECRET || "dev-secret-change-me",
    { expiresIn: "7d" }
  );
  return res.json({ success: true, token });
});

router.get("/me", verifyToken, (req, res) => {
  res.json({ success: true, user: req.user });
});

export default router;
`,
      "utf8"
    );

    // Append JWT_SECRET to .env.example if present
    const envPath = path.join(projectPath, ".env.example");
    if (fs.existsSync(envPath)) {
      const existing = fs.readFileSync(envPath, "utf8");
      if (!existing.includes("JWT_SECRET")) {
        fs.appendFileSync(envPath, "\n# Authentication\nJWT_SECRET=replace_with_a_strong_random_secret\n");
      }
    }
  }

  if (extras.includes("zod")) {
    extraDeps.push("zod");
    fs.mkdirSync(path.join(projectPath, "middlewares"), { recursive: true });
    fs.writeFileSync(
      path.join(projectPath, "middlewares", "validate.js"),
      `import { z } from "zod";

/**
 * Zod request body validation middleware.
 * Usage: router.post('/items', validate(mySchema), handler)
 */
export function validate(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten().fieldErrors,
      });
    }
    req.body = parsed.data;
    next();
  };
}

export const exampleItemSchema = z.object({
  title: z.string().min(2),
  completed: z.boolean().optional(),
});
`,
      "utf8"
    );
  }

  if (extras.includes("socketio") && serverType !== "graphql-standalone") {
    extraDeps.push("socket.io");
    fs.mkdirSync(path.join(projectPath, "config"), { recursive: true });
    fs.writeFileSync(
      path.join(projectPath, "config", "socket.js"),
      `import { Server } from "socket.io";

/**
 * Attach Socket.io to an HTTP server:
 *   import http from "http";
 *   const httpServer = http.createServer(app);
 *   initSocket(httpServer);
 *   httpServer.listen(PORT, ...);
 */
export function initSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: "*", methods: ["GET", "POST"] },
  });

  io.on("connection", (socket) => {
    console.log("🔌 Socket connected:", socket.id);
    socket.on("disconnect", () => {
      console.log("🔌 Socket disconnected:", socket.id);
    });
  });

  return io;
}
`,
      "utf8"
    );
  }

  if (extras.includes("docker")) {
    fs.writeFileSync(
      path.join(projectPath, "Dockerfile"),
      `FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 3000
CMD ["npm", "start"]
`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(projectPath, ".dockerignore"),
      `node_modules
.env
.git
.jaimeet
coverage
dist
`,
      "utf8"
    );
  }

  if (extraDeps.length > 0) {
    await installDependencies(projectPath, extraDeps, []);
  }
}
