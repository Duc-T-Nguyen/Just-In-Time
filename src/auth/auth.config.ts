import type { NextAuthConfig } from "next-auth";

/**
 * Edge/proxy-safe Auth.js configuration (no DB or bcrypt imports).
 * The full config with the Credentials provider lives in ./index.ts.
 */
export const authConfig = {
  pages: {
    signIn: "/login",
  },
  session: {
    // Credentials provider requires JWT sessions.
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 14, // 14 days
  },
  trustHost: true,
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.sub && session.user) session.user.id = token.sub;
      return session;
    },
  },
} satisfies NextAuthConfig;
