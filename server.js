import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import rateLimit from "express-rate-limit";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(cors({
  origin: process.env.CLIENT_ORIGIN?.split(",") || true
}));

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use(
  "/api/auth",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30
  })
);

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

// DATABASE MODELS
const scrimSchema = new mongoose.Schema({
  key: { type: String, unique: true },
  title: String,
  entryFee: { type: Number, default: 0 },
  totalSlots: { type: Number, default: 60 },
  active: { type: Boolean, default: true }
}, { timestamps: true });

const teamSchema = new mongoose.Schema({
  accessCode: {
    type: String,
    required: true,
    unique: true,
    index: true,
    default: () => crypto.randomBytes(18).toString("hex")
  },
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

const Admin = mongoose.model("Admin", new mongoose.Schema({
  email: { type: String, unique: true },
  passwordHash: String
}));

const Scrim = mongoose.model("Scrim", scrimSchema);
const Team = mongoose.model("Team", teamSchema);
const Room = mongoose.model("Room", roomSchema);
const Settings = mongoose.model("Settings", settingsSchema);

// CREATE THE 8 SEPARATE ROOMS
async function seedData() {
  const times = [
    ["3pm", "3 PM"],
    ["8pm", "8 PM"],
    ["10pm", "10 PM"],
    ["12pm", "12 AM"]
  ];

  for (const [timeKey, timeLabel] of times) {
    const legacyKey = timeKey === "12pm" ? "12am" : timeKey;
    const room1Key = `${timeKey}-r1`;
    const room2Key = `${timeKey}-r2`;

    const legacy = await Scrim.findOne({ key: legacyKey });

    if (legacy && !(await Scrim.exists({ key: room1Key }))) {
      legacy.key = room1Key;
      legacy.title = `${timeLabel} · Room 1`;
      legacy.totalSlots = 60;
      await legacy.save();

      await Team.updateMany(
        { scrimKey: legacyKey },
        { $set: { scrimKey: room1Key } }
      );

      await Room.updateMany(
        { scrimKey: legacyKey },
        { $set: { scrimKey: room1Key } }
      );
    }

    await Scrim.updateOne(
      { key: room1Key },
      {
        $setOnInsert: {
          key: room1Key,
          title: `${timeLabel} · Room 1`,
          entryFee: 500,
          totalSlots: 60,
          active: true
        }
      },
      { upsert: true }
    );

    await Scrim.updateOne(
      { key: room2Key },
      {
        $setOnInsert: {
          key: room2Key,
          title: `${timeLabel} · Room 2`,
          entryFee: 500,
          totalSlots: 60,
          active: true
        }
      },
      { upsert: true }
    );

    await Room.updateOne(
      { scrimKey: room1Key },
      { $setOnInsert: { scrimKey: room1Key } },
      { upsert: true }
    );

    await Room.updateOne(
      { scrimKey: room2Key },
      { $setOnInsert: { scrimKey: room2Key } },
      { upsert: true }
    );
  }

  await Settings.updateOne({}, { $setOnInsert: {} }, { upsert: true });

  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const email = process.env.ADMIN_EMAIL.toLowerCase();
    const exists = await Admin.findOne({ email });

    if (!exists) {
      const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
      await Admin.create({ email, passwordHash });
      console.log("Initial admin account created.");
    }
  }
}// DATABASE CONNECTION
let dbReadyPromise;
let seedDone = false;

async function connectDatabase() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is missing.");
  }

  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is missing.");
  }

  if (mongoose.connection.readyState !== 1) {
    if (!dbReadyPromise) {
      dbReadyPromise = mongoose.connect(process.env.MONGODB_URI)
        .catch(error => {
          dbReadyPromise = null;
          throw error;
        });
    }

    await dbReadyPromise;
  }

  if (!seedDone) {
    if (!connectDatabase.seedPromise) {
      connectDatabase.seedPromise = seedData()
        .then(() => {
          seedDone = true;
          console.log("Database seed completed.");
        })
        .catch(error => {
          connectDatabase.seedPromise = null;
          throw error;
        });
    }

    await connectDatabase.seedPromise;
  }
}

app.use("/api", async (_req, res, next) => {
  try {
    await connectDatabase();
    next();
  } catch (error) {
    console.error("Database connection error:", error);
    res.status(503).json({ error: "Database temporarily unavailable." });
  }
});

function adminOnly(req, res, next) {
  const token = req.headers.authorization?.replace("Bearer ", "");

  if (!token) {
    return res.status(401).json({ error: "Admin login required." });
  }

  try {
    req.admin = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "Session expired. Please log in again."
    });
  }
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const { email, password } = req.body || {};

    const admin = await Admin.findOne({
      email: String(email || "").toLowerCase()
    });

    if (!admin || !(await bcrypt.compare(
      String(password || ""),
      admin.passwordHash
    ))) {
      return res.status(401).json({
        error: "Incorrect email or password."
      });
    }

    const token = jwt.sign(
      { id: admin._id, email: admin.email },
      process.env.JWT_SECRET,
      { expiresIn: "8h" }
    );

    res.json({ token, email: admin.email });
  } catch (error) {
    next(error);
  }
});

// PUBLIC WEBSITE DATA
app.get("/api/public", async (_req, res, next) => {
  try {
    const [scrimsRaw, teams, settings] = await Promise.all([
      Scrim.find().lean(),
      Team.find({ status: "Confirmed" })
        .select("-paymentImage -paymentMime")
        .lean(),
      Settings.findOne().lean()
    ]);

    const order = {
      "3pm": 1,
      "8pm": 2,
      "10pm": 3,
      "12pm": 4,
      "12am": 4
    };

    const scrims = scrimsRaw.sort((a, b) => {
      const aTime = a.key.split("-")[0];
      const bTime = b.key.split("-")[0];

      if (order[aTime] !== order[bTime]) {
        return (order[aTime] || 99) - (order[bTime] || 99);
      }

      return a.key.localeCompare(b.key);
    });

    const counts = {};

    for (const scrim of scrims) {
      counts[scrim.key] = {
        confirmed: teams.filter(t => t.scrimKey === scrim.key).length,
        pending: await Team.countDocuments({
          scrimKey: scrim.key,
          status: "Pending"
        })
      };
    }

    res.json({
      scrims,
      teams: teams.map(t => ({
        teamName: t.teamName,
        scrimKey: t.scrimKey
      })),
      counts,
      settings
    });
  } catch (error) {
    next(error);
  }
});

// CREATE BOOKING
app.post("/api/teams", upload.single("payment"), async (req, res, next) => {
  try {
    const { teamName, scrimKey } = req.body || {};

    if (!teamName?.trim() || !scrimKey) {
      return res.status(400).json({
        error: "Team name and scrim are required."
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

    const accessCode = crypto.randomBytes(18).toString("hex");

    const team = await Team.create({
      accessCode,
      teamName: teamName.trim(),
      scrimKey,
      paymentImage: req.file
        ? req.file.buffer.toString("base64")
        : "",
      paymentMime: req.file?.mimetype || "",
      status: "Pending"
    });

    res.status(201).json({
      message: "Booking request submitted. Save your private access code; room details appear only after admin approval.",
      teamId: team._id,
      accessCode
    });
  } catch (error) {
    next(error);
  }
});// CUSTOMER BOOKINGS + MATCHING ROOM CREDENTIALS
app.post("/api/my-rooms", async (req, res, next) => {
  try {
    const codes = Array.isArray(req.body?.accessCodes)
      ? req.body.accessCodes
          .filter(c => typeof c === "string" && /^[a-f0-9]{36}$/.test(c))
          .slice(0, 50)
      : [];

    if (!codes.length) {
      return res.json({ bookings: [], rooms: [] });
    }

    const bookings = await Team.find({
      accessCode: { $in: codes }
    })
      .select("teamName scrimKey status")
      .lean();

    const confirmedKeys = [
      ...new Set(
        bookings
          .filter(booking => booking.status === "Confirmed")
          .map(booking => booking.scrimKey)
      )
    ];

    const roomDocs = confirmedKeys.length
      ? await Room.find({
          scrimKey: { $in: confirmedKeys }
        }).lean()
      : [];

    const roomMap = new Map(
      roomDocs.map(room => [
        room.scrimKey,
        {
          roomId: room.roomId || "",
          password: room.password || ""
        }
      ])
    );

    const customerBookings = bookings.map(booking => {
      const matchingRoom = booking.status === "Confirmed"
        ? roomMap.get(booking.scrimKey)
        : null;

      const credentialsReady = Boolean(
        matchingRoom?.roomId && matchingRoom?.password
      );

      return {
        teamName: booking.teamName,
        scrimKey: booking.scrimKey,
        status: booking.status,
        room: credentialsReady ? matchingRoom : null
      };
    });

    const rooms = roomDocs
      .filter(room => room.roomId && room.password)
      .map(room => ({
        scrimKey: room.scrimKey,
        roomId: room.roomId,
        password: room.password
      }));

    res.json({
      bookings: customerBookings,
      rooms
    });
  } catch (error) {
    next(error);
  }
});

// ADMIN OVERVIEW
app.get("/api/admin/overview", adminOnly, async (_req, res, next) => {
  try {
    const [teams, scrims, rooms, settings] = await Promise.all([
      Team.find().sort({ createdAt: -1 }),
      Scrim.find(),
      Room.find(),
      Settings.findOne()
    ]);

    const payments = teams.reduce((sum, team) => {
      const fee = scrims.find(s => s.key === team.scrimKey)?.entryFee || 0;
      return sum + (team.status === "Confirmed" ? fee : 0);
    }, 0);

    res.json({
      teams: teams.map(team => ({
        id: team._id,
        teamName: team.teamName,
        scrimKey: team.scrimKey,
        status: team.status,
        createdAt: team.createdAt,
        hasPayment: Boolean(team.paymentImage),
        paymentUrl: team.paymentImage
          ? `data:${team.paymentMime};base64,${team.paymentImage}`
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
  } catch (error) {
    next(error);
  }
});
// ADMIN: CONFIRM / REJECT BOOKING
app.patch("/api/admin/teams/:id", adminOnly, async (req, res, next) => {
  try {
    const { status } = req.body || {};

    if (!["Pending", "Confirmed", "Rejected"].includes(status)) {
      return res.status(400).json({ error: "Invalid status." });
    }

    const team = await Team.findById(req.params.id);

    if (!team) {
      return res.status(404).json({ error: "Team not found." });
    }

    if (status === "Rejected") {
      await Team.deleteOne({ _id: team._id });
      return res.json({ message: "Booking rejected and removed." });
    }

    if (status === "Confirmed" && team.status !== "Confirmed") {
      const scrim = await Scrim.findOne({ key: team.scrimKey });

      const count = await Team.countDocuments({
        scrimKey: team.scrimKey,
        status: "Confirmed"
      });

      if (!scrim || count >= scrim.totalSlots) {
        return res.status(409).json({ error: "No remaining slots." });
      }
    }

    team.status = status;
    await team.save();

    res.json({ message: `Team marked ${status}.` });
  } catch (error) {
    next(error);
  }
});

// ADMIN: UPDATE SCRIM SETTINGS
app.patch("/api/admin/scrims/:key", adminOnly, async (req, res, next) => {
  try {
    const { entryFee, totalSlots, active } = req.body || {};
    const update = {};

    if (Number.isFinite(Number(entryFee)) && Number(entryFee) >= 0) {
      update.entryFee = Number(entryFee);
    }

    if (
      Number.isFinite(Number(totalSlots)) &&
      Number(totalSlots) >= 1 &&
      Number(totalSlots) <= 60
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
  } catch (error) {
    next(error);
  }
});

// ADMIN: SAVE CREDENTIALS FOR ONE SPECIFIC ROOM
app.patch("/api/admin/rooms/:key", adminOnly, async (req, res, next) => {
  try {
    const { roomId, password } = req.body || {};
    const scrimKey = req.params.key;

    const scrimExists = await Scrim.exists({ key: scrimKey });

    if (!scrimExists) {
      return res.status(404).json({ error: "Room/time slot not found." });
    }

    const cleanRoomId = String(roomId || "").trim();
    const cleanPassword = String(password || "").trim();

    const room = await Room.findOneAndUpdate(
      { scrimKey },
      {
        $set: {
          roomId: cleanRoomId,
          password: cleanPassword,
          visibleFrom: new Date(),
          expiresAt: null
        },
        $setOnInsert: { scrimKey }
      },
      { new: true, upsert: true, runValidators: true }
    );

    res.json({
      message: "Room details saved for this scrim.",
      room
    });
  } catch (error) {
    next(error);
  }
});

// ADMIN: UPDATE GENERAL SETTINGS
app.patch("/api/admin/settings", adminOnly, async (req, res, next) => {
  try {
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
  } catch (error) {
    next(error);
  }
});

// ERROR HANDLER
app.use((err, _req, res, _next) => {
  console.error(err);

  if (res.headersSent) return;

  res.status(400).json({
    error: err.message || "Request failed."
  });
});

// FRONTEND
app.use((_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

export default app;

// LOCAL SERVER START
if (!process.env.VERCEL) {
  async function start() {
    await connectDatabase();

    app.listen(PORT, () => {
      console.log(`Battle Grid server running at http://localhost:${PORT}`);
    });
  }

  start().catch(error => {
    console.error("Server startup failed:", error);
    process.exit(1);
  });
}
