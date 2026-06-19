import { PrismaClient } from "@prisma/client";

declare global {
  var prismaClient: PrismaClient | undefined;
}

// Prevent multiple instances in development due to hot module reloading
const prisma = global.prismaClient || new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  global.prismaClient = prisma;
}

export default prisma;
