// Template for generated projects using Prisma ORM
export const prismaConnectionTemplate = `
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

/**
 * Connect to database using Prisma ORM
 * Configure DATABASE_URL in .env and run: npx prisma generate
 */
export const connectPrisma = async () => {
  if (!process.env.DATABASE_URL) {
    console.log("⚠️  DATABASE_URL not configured. Update .env to enable Prisma connection.");
    return null;
  }

  try {
    await prisma.$connect();
    console.log("✅ Connected to database via Prisma ORM!");
    return prisma;
  } catch (error) {
    console.error("❌ Error connecting via Prisma:", error);
    process.exit(1);
  }
};
`;

export const prismaSchemaTemplate = `// Prisma Schema Starter
// Update provider to "postgresql", "mysql", or "sqlite" and set DATABASE_URL in .env

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model User {
  id        Int      @id @default(autoincrement())
  email     String   @unique
  name      String?
  createdAt DateTime @default(now())
}
`;
