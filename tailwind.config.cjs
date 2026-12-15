const {
  hover,
} = require("@testing-library/user-event/dist/cjs/convenience/hover.js");

module.exports = {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: "#1d4ed8",
          hover: "#1e40af",
          soft: "#eff6ff",
        },
        success: {
          DEFAULT: "#166534",
          soft: "#f0fdf4",
        },
        danger: {
          DEFAULT: "#b91c1c",
          soft: "#fef2f2",
        },
      },
    },
  },
  plugins: [],
};
