import { getMcpHandler } from "@/lib/mcp"

// Authenticated by bearer token inside the handler (see proxy.ts PUBLIC_PATHS).
export const dynamic = "force-dynamic"

const handle = (req: Request) => getMcpHandler().handle(req)

export { handle as GET, handle as POST, handle as DELETE }
