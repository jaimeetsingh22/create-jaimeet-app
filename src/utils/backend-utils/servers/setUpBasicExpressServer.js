// Basic Express Server Setup Utility
// Creates a full Express REST API project structure

import fs from "fs";
import path from "path";
import { backend_with_API_data } from "../../../constants/backendData.js";
import { setupNpm, installDependencies } from "../../installDeps.js";
import { generateGitignore, generateEnvExample, generateReadme } from "../generateProjectFiles.js";
import { initGitRepo } from "../initGitRepo.js";
import { mongoDBConnectionTemplate } from "../databases/connectMongoDB.js";
import { sequelizeConnectionTemplate } from "../databases/connectSequelize.js";
import { mysqlConnectionTemplate } from "../databases/connectMySQL.js";
import { prismaConnectionTemplate, prismaSchemaTemplate } from "../databases/connectPrisma.js";
import { applyBackendExtras } from "../applyBackendExtras.js";

/**
 * Set up Basic Express Server with database & optional extras support
 * @param {string} projectName
 * @param {string} projectPath
 * @param {string} databaseType - 'mongodb' | 'sequelize' | 'mysql-native' | 'prisma'
 * @param {string[]} [extras=[]]
 */
export async function setUpBasicExpressServer(projectName, projectPath, databaseType, extras = []) {
  const folders = [
    "config",
    "connections",
    "middlewares",
    "models",
    "routes",
    "controllers",
  ];
  if (databaseType === "prisma") folders.push("prisma");

  folders.forEach((folder) => {
    fs.mkdirSync(path.join(projectPath, folder), { recursive: true });
  });

  const files = {
    "middlewares/middleware.js": backend_with_API_data.middlewares,
    "routes/route.js": backend_with_API_data.route,
    "config/config.js": "// Write your configuration code here\n",
  };

  switch (databaseType) {
    case "mongodb":
      files["connections/connectMongoDB.js"] = mongoDBConnectionTemplate;
      break;
    case "sequelize":
      files["connections/connectSequelize.js"] = sequelizeConnectionTemplate;
      break;
    case "mysql-native":
      files["connections/connectMySQL.js"] = mysqlConnectionTemplate;
      break;
    case "prisma":
      files["connections/connectPrisma.js"] = prismaConnectionTemplate;
      files["prisma/schema.prisma"] = prismaSchemaTemplate;
      break;
  }

  files["index.js"] = generateExpressIndex(databaseType, extras);

  for (const [file, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(projectPath, file), content.trimStart());
  }

  generateGitignore(projectPath);
  generateEnvExample(projectPath, databaseType);
  generateReadme(projectPath, {
    projectName,
    serverType: "express",
    databaseType,
    isSSR: false,
  });

  await setupNpm(projectPath, {
    start: "node index.js",
    dev: "nodemon index.js",
  });

  const deps = ["express", "cors", "dotenv"];
  const devDeps = ["nodemon"];
  switch (databaseType) {
    case "mongodb":
      deps.push("mongoose");
      break;
    case "sequelize":
      deps.push("sequelize", "mysql2", "pg");
      break;
    case "mysql-native":
      deps.push("mysql2");
      break;
    case "prisma":
      deps.push("@prisma/client");
      devDeps.push("prisma");
      break;
  }

  await installDependencies(projectPath, deps, devDeps);
  await applyBackendExtras(projectPath, extras, { serverType: "express" });
  await initGitRepo(projectPath);
}

function generateExpressIndex(databaseType, extras = []) {
  const serverText = "`Server is running on http://localhost:${PORT}`";
  const hasSecurity = extras.includes("security");
  const hasJwt = extras.includes("jwtAuth");
  const hasSocket = extras.includes("socketio");

  let dbImport = "";
  let dbConnect = "";

  switch (databaseType) {
    case "mongodb":
      dbImport = `import { connectMongoDB } from './connections/connectMongoDB.js';`;
      dbConnect = `// Connect to database\nawait connectMongoDB();`;
      break;
    case "sequelize":
      dbImport = `import { connectSequelize } from './connections/connectSequelize.js';`;
      dbConnect = `// Connect to database\nawait connectSequelize();`;
      break;
    case "mysql-native":
      dbImport = `import { connectMySQL } from './connections/connectMySQL.js';`;
      dbConnect = `// Connect to database\nconst dbConnection = await connectMySQL();`;
      break;
    case "prisma":
      dbImport = `import { connectPrisma } from './connections/connectPrisma.js';`;
      dbConnect = `// Connect to database\nawait connectPrisma();`;
      break;
  }

  return `import dotenv from 'dotenv';
dotenv.config();
${hasSocket ? "import http from 'node:http';\n" : ""}import express from 'express';
import cors from 'cors';
${hasSecurity ? "import helmet from 'helmet';\n" : ""}${dbImport}
import { Middleware } from './middlewares/middleware.js';
${hasSecurity ? "import { notFoundHandler, errorHandler } from './middlewares/errorHandler.js';\n" : ""}${hasSocket ? "import { initSocket } from './config/socket.js';\n" : ""}import route from './routes/route.js';
${hasJwt ? "import authRoutes from './routes/authRoutes.js';\n" : ""}
const app = express();
const PORT = process.env.PORT || 3000;

${dbConnect}

// Middlewares
${hasSecurity ? "app.use(helmet());\n" : ""}app.use(cors());
app.use(express.json());
app.use(Middleware);

// Root & Health endpoints
app.get('/', (req, res) => {
  res.json({ message: 'Welcome to your Express API!' });
});
${hasSecurity ? "\napp.get('/health', (_req, res) => {\n  res.json({ status: 'ok', uptime: process.uptime() });\n});\n" : ""}
// API routes
app.use('/api', route);
${hasJwt ? "app.use('/api/auth', authRoutes);\n" : ""}${hasSecurity ? "\n// 404 & Global error handlers\napp.use(notFoundHandler);\napp.use(errorHandler);\n" : ""}
${hasSocket ? `const httpServer = http.createServer(app);\ninitSocket(httpServer);\n\nhttpServer.listen(PORT, () => {\n  console.log(${serverText});\n});` : `app.listen(PORT, () => {\n  console.log(${serverText});\n});`}
`;
}
