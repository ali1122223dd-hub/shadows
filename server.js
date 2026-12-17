import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import rateLimit from "express-rate-limit";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");

app.use(cors({
  origin: process.env.CLIENT_ORIGIN
    ? process.env.CLIENT_ORIGIN.split(",")
    : true
}));

app.use(express.json({ limit: "2mb" }));
app.use(express.static(publicDir));

app.use(
  "/api/auth",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30
  })
);

// MongoDB connection and initialization
let dbPromise;
let seedPromise;

async function connectDB() {
  if (mongoose.connection.readyState === 1) return;

  if (!dbPromise) {
    dbPromise = mongoose.connect(process.env.MONGODB_URI)
      .catch(err => {
        dbPromise = null;
        throw err;
      });
  }

  await dbPromise;
}

const scrimSchema = new mongoose.Schema({
  key: { type: String, unique: true },
  title: String,
  entryFee: { type: Number, default: 0 },
  totalSlots: { type: Number, default: 17 },
  active: { type: Boolean, default: true }
}, { timestamps: true });

const teamSchema = new mongoose.Schema({
  leaderUid: { type: String, required: true, trim: true },
  teamName: { type: String, required: true, trim: true },
  scrimKey: { type: String, required: true },
  paymentImage: { type: String, default: "" },
  paymentMime: { type: String, default: "" },
  status: {
    type: String,
    enum: ["Pending", "Confirmed", "Rejected"],
    default: "Pending"
  }
}, { timestamps: true });

const roomSchema = new mongoose.Schema({
  scrimKey: { type: String, unique: true },
  roomId: { type: String, default: "" },
  password: { type: String, default: "" },
  visibleFrom: { type: Date, default: null },
  expiresAt: { type: Date, default: null }
}, { timestamps: true });

const settingsSchema = new mongoose.Schema({
  maps: {
    type: [String],
    default: ["Erangel", "Miramar", "Sanhok", "Vikendi"]
  },
  currentMapIndex: { type: Number, default: 0 },
  mapChangedAt: { type: Date, default: Date.now },
  mapDurationMinutes: { type: Number, default: 60 },
  notice: {
    type: String,
    default: "Payment details are allowed for any issue. Contact us on WhatsApp."
  },
  whatsapp: { type: String, default: "" }
});

const adminSchema = new mongoose.Schema({
  email: { type: String, unique: true },
  passwordHash: String
});

const Admin = mongoose.models.Admin ||
  mongoose.model("Admin", adminSchema);

const Scrim = mongoose.models.Scrim ||
  mongoose.model("Scrim", scrimSchema);

const Team = mongoose.models.Team ||
  mongoose.model("Team", teamSchema);

const Room = mongoose.models.Room ||
  mongoose.model("Room", roomSchema);

const Settings = mongoose.models.Settings ||
  mongoose.model("Settings", settingsSchema);

async function seedData() {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    const defaults = [
      ["8pm", "8 PM Scrims"],
      ["10pm", "10 PM Scrims"],
      ["3pm", "3 PM Scrims"],
      ["12am", "12 AM Scrims"]
    ];

    for (const [key, title] of defaults) {
      await Scrim.updateOne(
        { key },
        {
          $setOnInsert: {
            key,
            title,
            entryFee: 500,
            totalSlots: 17
          }
        },
        { upsert: true }
      );

      await Room.updateOne(
        { scrimKey: key },
        { $setOnInsert: { scrimKey: key } },
        { upsert: true }
      );
    }

    await Settings.updateOne(
      {},
      { $setOnInsert: {} },
      { upsert: true }
    );

    if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
      const email = process.env.ADMIN_EMAIL.toLowerCase();

      const exists = await Admin.findOne({ email });

      if (!exists) {
        const passwordHash = await bcrypt.hash(
          process.env.ADMIN_PASSWORD,
          12
        );

        await Admin.create({ email, passwordHash });
        console.log("Initial admin account created.");
      }
    }
  })().catch(err => {
    seedPromise = null;
    throw err;
  });

  return seedPromise;
}

// Async route error handler
const asyncHandler = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Health check does not require database
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    message: "Shadow Grid API is running."
  });
});

// Connect database before other API routes
app.use("/api", asyncHandler(async (_req, _res, next) => {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is missing in environment variables.");
  }

  await connectDB();
  await seedData();
  next();
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG or WEBP screenshots are allowed."));
    }
    cb(null, true);
  }
});

function adminOnly(req, res, next) {
  const token = req.headers.authorization?.replace("Bearer ", "");

  if (!token) {
    return res.status(401).json({ error: "Admin login required." });
  }

  try {
    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is missing.");
    }

    req.admin = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "Session expired. Please log in again."
    });
  }
}

// Admin login
app.post("/api/auth/login", asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};

  const admin = await Admin.findOne({
    email: String(email || "").toLowerCase()
  });

  if (
    !admin ||
    !(await bcrypt.compare(
      String(password || ""),
      admin.passwordHash
    ))
  ) {
    return res.status(401).json({
      error: "Incorrect email or password."
    });
  }

  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is missing.");
  }

  const token = jwt.sign(
    { id: admin._id, email: admin.email },
    process.env.JWT_SECRET,
    { expiresIn: "8h" }
  );

  res.json({ token, email: admin.email });
}));

// Public data
app.get("/api/public", asyncHandler(async (_req, res) => {
  const [scrims, teams, rooms, settings] = await Promise.all([
    Scrim.find().sort({ createdAt: 1 }).lean(),
    Team.find({ status: "Confirmed" })
      .select("-paymentImage -paymentMime")
      .lean(),
    Room.find().lean(),
    Settings.findOne().lean()
  ]);

  const now = Date.now();

  const safeRooms = rooms.map(r => {
    const available = Boolean(
      r.roomId &&
      r.password &&
      r.visibleFrom &&
      r.expiresAt &&
      now >= +new Date(r.visibleFrom) &&
      now < +new Date(r.expiresAt)
    );

    return {
      scrimKey: r.scrimKey,
      available,
      roomId: available ? r.roomId : "",
      password: available ? r.password : "",
      expiresAt: r.expiresAt
    };
  });

  const counts = {};

  for (const s of scrims) {
    counts[s.key] = {
      confirmed: teams.filter(
        t => t.scrimKey === s.key
      ).length,
      pending: await Team.countDocuments({
        scrimKey: s.key,
        status: "Pending"
      })
    };
  }

  res.json({ scrims, teams, rooms: safeRooms, counts, settings });
}));

// Team registration
app.post("/api/teams", upload.single("payment"), asyncHandler(async (req, res) => {
  const { leaderUid, teamName, scrimKey } = req.body || {};

  if (!leaderUid?.trim() || !teamName?.trim() || !scrimKey) {
    return res.status(400).json({
      error: "Leader UID, team name and scrim are required."
    });
  }

  const scrim = await Scrim.findOne({
    key: scrimKey,
    active: true
  });

  if (!scrim) {
    return res.status(400).json({
      error: "This scrim is not available."
    });
  }

  const confirmed = await Team.countDocuments({
    scrimKey,
    status: "Confirmed"
  });

  const pending = await Team.countDocuments({
    scrimKey,
    status: "Pending"
  });

  if (confirmed + pending >= scrim.totalSlots) {
    return res.status(409).json({
      error: "All slots are currently reserved or full."
    });
  }

  const team = await Team.create({
    leaderUid: leaderUid.trim(),
    teamName: teamName.trim(),
    scrimKey,
    paymentImage: req.file
      ? req.file.buffer.toString("base64")
      : "",
    paymentMime: req.file?.mimetype || "",
    status: "Pending"
  });

  res.status(201).json({
    message: "Request submitted. Your slot will remain pending until admin verifies payment.",
    teamId: team._id
  });
}));

// Admin overview
app.get("/api/admin/overview", adminOnly, asyncHandler(async (_req, res) => {
  const [teams, scrims, rooms, settings] = await Promise.all([
    Team.find().sort({ createdAt: -1 }),
    Scrim.find(),
    Room.find(),
    Settings.findOne()
  ]);

  const payments = teams.reduce((sum, t) =>
    sum + (
      t.status === "Confirmed"
        ? (scrims.find(s => s.key === t.scrimKey)?.entryFee || 0)
        : 0
    ), 0
  );

  res.json({
    teams: teams.map(t => ({
      id: t._id,
      leaderUid: t.leaderUid,
      teamName: t.teamName,
      scrimKey: t.scrimKey,
      status: t.status,
      createdAt: t.createdAt,
      hasPayment: Boolean(t.paymentImage),
      paymentUrl: t.paymentImage
        ? `data:${t.paymentMime};base64,${t.paymentImage}`
        : ""
    })),
    scrims,
    rooms,
    settings,
    stats: {
      total: teams.length,
      confirmed: teams.filter(t => t.status === "Confirmed").length,
      pending: teams.filter(t => t.status === "Pending").length,
      payments
    }
  });
}));

// Update team status
app.patch("/api/admin/teams/:id", adminOnly, asyncHandler(async (req, res) => {
  const { status } = req.body || {};

  if (!["Pending", "Confirmed", "Rejected"].includes(status)) {
    return res.status(400).json({ error: "Invalid status." });
  }

  const team = await Team.findById(req.params.id);

  if (!team) {
    return res.status(404).json({ error: "Team not found." });
  }

  if (status === "Confirmed" && team.status !== "Confirmed") {
    const scrim = await Scrim.findOne({ key: team.scrimKey });

    if (!scrim) {
      return res.status(404).json({ error: "Scrim not found." });
    }

    const count = await Team.countDocuments({
      scrimKey: team.scrimKey,
      status: "Confirmed"
    });

    if (count >= scrim.totalSlots) {
      return res.status(409).json({ error: "No remaining slots." });
    }
  }

  team.status = status;
  await team.save();

  res.json({ message: `Team marked ${status}.` });
}));

// Update scrim
app.patch("/api/admin/scrims/:key", adminOnly, asyncHandler(async (req, res) => {
  const { entryFee, totalSlots, active } = req.body || {};
  const update = {};

  if (Number.isFinite(Number(entryFee)) && Number(entryFee) >= 0) {
    update.entryFee = Number(entryFee);
  }

  if (
    Number.isFinite(Number(totalSlots)) &&
    Number(totalSlots) >= 1 &&
    Number(totalSlots) <= 100
  ) {
    update.totalSlots = Number(totalSlots);
  }

  if (typeof active === "boolean") {
    update.active = active;
  }

  const scrim = await Scrim.findOneAndUpdate(
    { key: req.params.key },
    update,
    { new: true }
  );

  if (!scrim) {
    return res.status(404).json({ error: "Scrim not found." });
  }

  res.json(scrim);
}));

// Update room
app.patch("/api/admin/rooms/:key", adminOnly, asyncHandler(async (req, res) => {
  const {
    roomId,
    password,
    durationMinutes = 5,
    visibleFrom
  } = req.body || {};

  const start = visibleFrom ? new Date(visibleFrom) : new Date();
  const duration = Math.max(
    1,
    Math.min(Number(durationMinutes) || 5, 60)
  );

  const room = await Room.findOneAndUpdate(
    { scrimKey: req.params.key },
    {
      roomId: String(roomId || "").trim(),
      password: String(password || "").trim(),
      visibleFrom: start,
      expiresAt: new Date(+start + duration * 60000)
    },
    { new: true, upsert: true }
  );

  res.json({ message: "Room details saved.", room });
}));

// Update settings
app.patch("/api/admin/settings", adminOnly, asyncHandler(async (req, res) => {
  const {
    maps,
    currentMapIndex,
    mapDurationMinutes,
    notice,
    whatsapp
  } = req.body || {};

  const update = {};

  if (
    Array.isArray(maps) &&
    maps.length &&
    maps.every(m => typeof m === "string" && m.trim())
  ) {
    update.maps = maps.map(m => m.trim());
  }

  if (Number.isInteger(Number(currentMapIndex))) {
    update.currentMapIndex = Math.max(0, Number(currentMapIndex));
  }

  if (Number(mapDurationMinutes) > 0) {
    update.mapDurationMinutes = Number(mapDurationMinutes);
  }

  if (typeof notice === "string") {
    update.notice = notice.slice(0, 1000);
  }

  if (typeof whatsapp === "string") {
    update.whatsapp = whatsapp.slice(0, 30);
  }

  update.mapChangedAt = new Date();

  const settings = await Settings.findOneAndUpdate(
    {},
    update,
    { new: true, upsert: true }
  );

  res.json(settings);
}));

// Frontend files in the repository root
function sendRootFile(res, filename) {
  const file = path.join(__dirname, filename);

  if (fs.existsSync(file)) {
    return res.sendFile(file);
  }

  return res.status(404).end();
}

app.get("/", (_req, res) => {
  const rootIndex = path.join(__dirname, "index.html");
  const publicIndex = path.join(publicDir, "index.html");

  if (fs.existsSync(rootIndex)) return res.sendFile(rootIndex);
  if (fs.existsSync(publicIndex)) return res.sendFile(publicIndex);

  res.status(404).send("index.html not found.");
});

app.get("/style.css", (_req, res) => {
  const publicFile = path.join(publicDir, "style.css");

  if (fs.existsSync(publicFile)) return res.sendFile(publicFile);
  sendRootFile(res, "style.css");
});

app.get("/app.js", (_req, res) => {
  const publicFile = path.join(publicDir, "app.js");

  if (fs.existsSync(publicFile)) return res.sendFile(publicFile);
  sendRootFile(res, "app.js");
});

app.get("/favicon.ico", (_req, res) => {
  const publicFile = path.join(publicDir, "favicon.ico");

  if (fs.existsSync(publicFile)) return res.sendFile(publicFile);
  sendRootFile(res, "favicon.ico");
});

// Unknown API routes
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found." });
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error("SERVER ERROR:", err);

  res.status(err.status || 500).json({
    error: err.message || "Internal server error."
  });
});

// Vercel serverless entry point
export default app;
