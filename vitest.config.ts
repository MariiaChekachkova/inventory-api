import { defineConfig } from "vitest/config";

const SEQUENTIAL = "tests/**/*.sequential.test.ts";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "parallel",
          include: ["tests/**/*.test.ts"],
          exclude: [SEQUENTIAL],
        },
      },
      {
        // Tests that hash with the production scrypt parameters (about 128 MB each).
        // One file at a time; tests inside a file already run one after another.
        test: {
          name: "sequential",
          include: [SEQUENTIAL],
          fileParallelism: false,
        },
      },
    ],
  },
});
