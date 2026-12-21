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

app.use(express.static(path.join(__dirname, "public"), {
  etag: true,
  lastModified: true,
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0
}));

app.use((req, res, next) => {
  req.requestId = crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
});

app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30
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

// DATABASE MODELS - EXISTING STRUCTURE PRESERVED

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

teamSchema.index({ scrimKey: 1, status: 1 });
teamSchema.index({ createdAt: -1 });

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

// DATABASE SEED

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

      await Promise.all([
        Team.updateMany(
          { scrimKey: legacyKey },
          { $set: { scrimKey: room1Key } }
        ),
        Room.updateMany(
          { scrimKey: legacyKey },
          { $set: { scrimKey: room1Key } }
        )
      ]);
    }

    await Promise.all([
      Scrim.updateOne(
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
      ),

      Scrim.updateOne(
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
      ),

      Room.updateOne(
        { scrimKey: room1Key },
        { $setOnInsert: { scrimKey: room1Key } },
        { upsert: true }
      ),

      Room.updateOne(
        { scrimKey: room2Key },
        { $setOnInsert: { scrimKey: room2Key } },
        { upsert: true }
      )
    ]);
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
        process.env.ADMIN_PASSWORD, 12
      );

      await Admin.create({ email, passwordHash });
      console.log("Initial admin account created.");
    }
  }
}

// DATABASE CONNECTION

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
      dbReadyPromise = mongoose.connect(
        process.env.MONGODB_URI,
        {
          maxPoolSize: 5,
          minPoolSize: 0,
          maxIdleTimeMS: 30000,
          serverSelectionTimeoutMS: 8000,
          socketTimeoutMS: 45000,
          autoIndex: true
        }
      ).catch(error => {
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

// HEALTH CHECK

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1
      ? "connected"
      : "not-connected"
  });
});

app.use("/api", async (_req, _res, next) => {
  try {
    await connectDatabase();
    next();
  } catch (error) {
    next(error);
  }
});

// ADMIN AUTHENTICATION

function adminOnly(req, res, next) {
  const token = req.headers.authorization?.replace("Bearer ", "");

  if (!token) {
    return res.status(401).json({
      error: "Admin login required."
    });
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

// PUBLIC DATA

app.get("/api/public", async (_req, res, next) => {
  try {
    const [scrims, relevantTeams, settings] = await Promise.all([
      Scrim.find()
        .select("key title entryFee totalSlots active")
        .lean(),

      Team.find({
        status: { $in: ["Confirmed", "Pending"] }
      })
        .select("teamName scrimKey status")
        .lean(),

      Settings.findOne()
        .select("maps currentMapIndex mapChangedAt mapDurationMinutes notice whatsapp")
        .lean()
    ]);

    const order = {
      "3pm": 1,
      "8pm": 2,
      "10pm": 3,
      "12pm": 4,
      "12am": 4
    };

    scrims.sort((a, b) => {
      const aTime = a.key.split("-")[0];
      const bTime = b.key.split("-")[0];

      return (order[aTime] || 99) - (order[bTime] || 99)
        || a.key.localeCompare(b.key);
    });

    const counts = Object.create(null);

    for (const scrim of scrims) {
      counts[scrim.key] = {
        confirmed: 0,
        pending: 0
      };
    }

    const confirmedTeams = [];

    for (const team of relevantTeams) {
      const bucket = counts[team.scrimKey];

      if (!bucket) continue;

      if (team.status === "Confirmed") {
        bucket.confirmed++;

        confirmedTeams.push({
          teamName: team.teamName,
          scrimKey: team.scrimKey
        });
      } else if (team.status === "Pending") {
        bucket.pending++;
      }
    }

    res.set(
      "Cache-Control",
      "public, max-age=5, stale-while-revalidate=10"
    );

    res.json({
      scrims,
      teams: confirmedTeams,
      counts,
      settings: settings || null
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

    const reserved = await Team.countDocuments({
      scrimKey,
      status: { $in: ["Confirmed", "Pending"] }
    });

    if (reserved >= scrim.totalSlots) {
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
});

// CUSTOMER ROOM DETAILS

app.post("/api/my-rooms", async (req, res, next) => {
  try {
    const codes = Array.isArray(req.body?.accessCodes)
      ? req.body.accessCodes
          .filter(c =>
            typeof c === "string" &&
            /^[a-f0-9]{36}$/.test(c)
          )
          .slice(0, 50)
      : [];

    if (!codes.length) {
      return res.json({
        bookings: [],
        rooms: []
      });
    }

    const bookings = await Team.find({
      accessCode: { $in: codes }
    })
      .select("teamName scrimKey status")
      .lean();

    const confirmedKeys = [
      ...new Set(
        bookings
          .filter(b => b.status === "Confirmed")
          .map(b => b.scrimKey)
      )
    ];

    const roomDocs = confirmedKeys.length
      ? await Room.find({
          scrimKey: { $in: confirmedKeys }
        })
          .select("scrimKey roomId password")
          .lean()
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

    res.json({
      bookings: customerBookings,
      rooms: roomDocs
        .filter(r => r.roomId && r.password)
        .map(r => ({
          scrimKey: r.scrimKey,
          roomId: r.roomId,
          password: r.password
        }))
    });
  } catch (error) {
    next(error);
  }
});

// ADMIN SCREENSHOT

app.get(
  "/api/admin/teams/:id/payment",
  adminOnly,
  async (req, res, next) => {
    try {
      const team = await Team.findById(req.params.id)
        .select("paymentImage paymentMime")
        .lean();

      if (!team || !team.paymentImage) {
        return res.status(404).json({
          error: "Payment screenshot not found."
        });
      }

      const imageBuffer = Buffer.from(
        team.paymentImage,
        "base64"
      );

      const mime = [
        "image/jpeg",
        "image/png",
        "image/webp"
      ].includes(team.paymentMime)
        ? team.paymentMime
        : "application/octet-stream";

      res.set({
        "Content-Type": mime,
        "Content-Length": imageBuffer.length,
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
        "Cross-Origin-Resource-Policy": "same-origin"
      });

      res.send(imageBuffer);
    } catch (error) {
      next(error);
    }
  }
);

// ADMIN OVERVIEW

app.get("/api/admin/overview", adminOnly, async (_req, res, next) => {
  try {
    const [teams, scrims, rooms, settings] = await Promise.all([
      Team.find()
        .select("teamName scrimKey status createdAt paymentMime")
        .sort({ createdAt: -1 })
        .lean(),

      Scrim.find()
        .select("key title entryFee totalSlots active")
        .lean(),

      Room.find()
        .select("scrimKey roomId password visibleFrom expiresAt")
        .lean(),

      Settings.findOne()
        .select("maps currentMapIndex mapChangedAt mapDurationMinutes notice whatsapp")
        .lean()
    ]);

    const feeByKey = new Map(
      scrims.map(s => [s.key, s.entryFee || 0])
    );

    let confirmed = 0;
    let pending = 0;
    let payments = 0;

    const adminTeams = teams.map(team => {
      if (team.status === "Confirmed") {
        confirmed++;
        payments += feeByKey.get(team.scrimKey) || 0;
      } else if (team.status === "Pending") {
        pending++;
      }

      return {
        id: String(team._id),
        teamName: team.teamName,
        scrimKey: team.scrimKey,
        status: team.status,
        createdAt: team.createdAt,
        hasPayment: Boolean(team.paymentMime)
      };
    });

    res.json({
      teams: adminTeams,
      scrims,
      rooms,
      settings: settings || null,
      stats: {
        total: teams.length,
        confirmed,
        pending,
        payments
      }
    });
  } catch (error) {
    next(error);
  }
});

// APPROVE / REJECT BOOKING

app.patch("/api/admin/teams/:id", adminOnly, async (req, res, next) => {
  try {
    const { status } = req.body || {};

    if (!["Pending", "Confirmed", "Rejected"].includes(status)) {
      return res.status(400).json({
        error: "Invalid status."
      });
    }

    const team = await Team.findById(req.params.id);

    if (!team) {
      return res.status(404).json({
        error: "Team not found."
      });
    }

    if (status === "Rejected") {
      await Team.deleteOne({ _id: team._id });

      return res.json({
        message: "Booking rejected and removed."
      });
    }

    if (status === "Confirmed" && team.status !== "Confirmed") {
      const [scrim, count] = await Promise.all([
        Scrim.findOne({ key: team.scrimKey })
          .select("totalSlots")
          .lean(),

        Team.countDocuments({
          scrimKey: team.scrimKey,
          status: "Confirmed"
        })
      ]);

      if (!scrim || count >= scrim.totalSlots) {
        return res.status(409).json({
          error: "No remaining slots."
        });
      }
    }

    team.status = status;
    await team.save();

    res.json({
      message: `Team marked ${status}.`
    });
  } catch (error) {
    next(error);
  }
});

// UPDATE SCRIM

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
      { $set: update },
      { new: true, runValidators: true }
    );

    if (!scrim) {
      return res.status(404).json({
        error: "Scrim not found."
      });
    }

    res.json(scrim);
  } catch (error) {
    next(error);
  }
});

// PUBLISH ROOM DETAILS

app.patch("/api/admin/rooms/:key", adminOnly, async (req, res, next) => {
  try {
    const scrimKey = req.params.key;

    const cleanRoomId = String(req.body?.roomId || "").trim();
    const cleanPassword = String(req.body?.password || "").trim();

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
      {
        new: true,
        upsert: true,
        runValidators: true
      }
    );

    res.json({
      message: "Room details saved for this scrim.",
      room
    });
  } catch (error) {
    next(error);
  }
});

// UPDATE SETTINGS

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
      update.currentMapIndex = Math.max(
        0,
        Number(currentMapIndex)
      );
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
      { $set: update },
      { new: true, upsert: true }
    );

    res.json(settings);
  } catch (error) {
    next(error);
  }
});

// CENTRAL ERROR HANDLER

app.use((err, req, res, _next) => {
  if (res.headersSent) return;

  let status = Number(err.status || err.statusCode) || 500;
  let message = "Internal server error.";

  if (err.name === "ValidationError") {
    status = 400;
    message = "Please check the submitted information.";
  } else if (err.name === "CastError") {
    status = 400;
    message = "Invalid record identifier.";
