import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const nextImports = {
  group: ["next", "next/*", "@/app/*", "**/app/**"],
  message: "src/server와 src/shared는 Next.js와 화면 코드에 의존하지 않습니다.",
};

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    files: ["src/server/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [nextImports] }] },
  },
  {
    files: ["src/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            nextImports,
            {
              group: ["pg", "drizzle-orm", "drizzle-orm/*", "@/server/*", "**/server/**"],
              message: "src/shared는 데이터베이스와 서버 코드에 의존하지 않습니다.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts"]),
]);
