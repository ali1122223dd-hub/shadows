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

app.set("trust proxy", 1);

// ==============================
// CORS AND MIDDLEWARE
// ==============================

const allowedOrigins = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(",").map(x => x.trim())
  : true;

app.use(cors({
  origin: allowedOrigins
}));

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.use(express.static(path.join(__dirname, "public"), {
  etag: true,
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0
}));

app.use((req, res, next) => {
  req.requestId = crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
});

app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false
}));

// ==============================
// IMAGE UPLOAD
// ==============================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 3 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowed.includes(file.mimetype)) {
      return cb(new Error(
        "Only JPG, PNG or WEBP screenshots are allowed."
      ));
    }

    cb(null, true);
  }
});

// ==============================
// DATABASE MODELS
// ==============================

const scrimSchema = new mongoose.Schema({
  key: {
    type: String,
    unique: true
  },
  title: String,
  entryFee: {
    type: Number,
    default: 0
  },
  totalSlots: {
    type: Number,
    default: 60
  },
  active: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

const teamSchema = new mongoose.Schema({
  accessCode: {
    type: String,
    required: true,
    unique: true,
    index: true,
    default: () => crypto.randomBytes(18).toString("hex")
  },
  teamName: {
    type: String,
    required: true,
    trim: true
  },
  scrimKey: {
    type: String,
    required: true
  },
  paymentImage: {
    type: String,
    default: ""
  },
  paymentMime: {
    type: String,
    default: ""
  },
  status: {
    type: String,
    enum: ["Pending", "Confirmed", "Rejected"],
    default: "Pending"
  }
}, {
  timestamps: true
});

teamSchema.index({ scrimKey: 1, status: 1 });
teamSchema.index({ createdAt: -1 });

const roomSchema = new mongoose.Schema({
  scrimKey: {
    type: String,
    unique: true
  },
  roomId: {
    type: String,
    default: ""
  },
  password: {
    type: String,
    default: ""
  },
  visibleFrom: {
    type: Date,
    default: null
  },
  expiresAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

const settingsSchema = new mongoose.Schema({
  maps: {
    type: [String],
    default: ["Erangel", "Miramar", "Sanhok", "Vikendi"]
  },
  currentMapIndex: {
    type: Number,
    default: 0
  },
  mapChangedAt: {
    type: Date,
    default: Date.now
  },
  mapDurationMinutes: {
    type: Number,
    default: 60
  },
  notice: {
    type: String,
    default: "Payment details are allowed for any issue. Contact us on WhatsApp."
  },
  whatsapp: {
    type: String,
    default: ""
  }
});

const adminSchema = new mongoose.Schema({
  email: {
    type: String,
    unique: true
  },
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

// ==============================
// MONGODB CONNECTION
// ==============================

// Reuse connection in Vercel.
// No automatic seed or legacy migration.

let dbReadyPromise = null;

async function connectDatabase() {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is missing.");
  }

  if (!dbReadyPromise) {
    dbReadyPromise = mongoose.connect(
      process.env.MONGODB_URI,
      {
        maxPoolSize: 5,
        minPoolSize: 0,
        maxIdleTimeMS: 30000,
        serverSelectionTimeoutMS: 10000,
        socketTimeoutMS: 45000,
        autoIndex: false
      }
    ).catch(error => {
      dbReadyPromise = null;
      throw error;
    });
  }

  await dbReadyPromise;
}

// ==============================
// HEALTH CHECK
// ==============================

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1
      ? "connected"
      : "not-connected"
  });
});

// ==============================
// DATABASE MIDDLEWARE
// ==============================

app.use("/api", async (_req, res, next) => {
  try {
    await connectDatabase();
    next();
  } catch (error) {
    console.error("MongoDB connection error:", error.message);

    res.status(503).json({
      error: "Database temporarily unavailable."
    });
  }
});

// ==============================
// ADMIN AUTHENTICATION
// ==============================

function adminOnly(req, res, next) {
  if (!process.env.JWT_SECRET) {
    return res.status(500).json({
      error: "JWT_SECRET is missing."
    });
  }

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

// ==============================
// ADMIN LOGIN
// ==============================

app.post("/api/auth/login", async (req, res, next) => {
  try {
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({
        error: "JWT_SECRET is missing."
      });
    }

    const { email, password } = req.body || {};

    const admin = await Admin.findOne({
      email: String(email || "").trim().toLowerCase()
    }).lean();

    if (
      !admin ||
      !(await bcrypt.compare(
        String(password || ""),
        admin.passwordHash || ""
      ))
    ) {
      return res.status(401).json({
        error: "Incorrect email or password."
      });
    }

    const token = jwt.sign(
      {
        id: admin._id,
        email: admin.email
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "8h"
      }
    );

    res.json({
      token,
      email: admin.email
    });

  } catch (error) {
    next(error);
  }
});

// ==============================
// PUBLIC WEBSITE DATA
// ==============================

app.get("/api/public", async (_req, res, next) => {
  try {
    const [scrims, teams, pendingCounts, settings] =
      await Promise.all([
        Scrim.find()
          .select("key title entryFee totalSlots active")
          .lean(),

        Team.find({
          status: "Confirmed"
        })
          .select("teamName scrimKey")
          .lean(),

        Team.aggregate([
          {
            $match: {
              status: "Pending"
            }
          },
          {
            $group: {
              _id: "$scrimKey",
              count: {
                $sum: 1
              }
            }
          }
        ]),

        Settings.findOne().lean()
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

      return (
        (order[aTime] || 99) -
        (order[bTime] || 99)
      ) || a.key.localeCompare(b.key);
    });

    const counts = {};

    const confirmedCounts = {};

    for (const team of teams) {
      confirmedCounts[team.scrimKey] =
        (confirmedCounts[team.scrimKey] || 0) + 1;
    }

    const pendingMap = Object.fromEntries(
      pendingCounts.map(item => [
        item._id,
        item.count
      ])
    );

    for (const scrim of scrims) {
      counts[scrim.key] = {
        confirmed: confirmedCounts[scrim.key] || 0,
        pending: pendingMap[scrim.key] || 0
      };
    }

    res.set(
      "Cache-Control",
      "public, max-age=5, stale-while-revalidate=10"
    );

    res.json({
      scrims,
      teams: teams.map(team => ({
        teamName: team.teamName,
        scrimKey: team.scrimKey
      })),
      counts,
      settings
    });

  } catch (error) {
    next(error);
  }
});

// ==============================
// TEAM REGISTRATION
// ==============================

app.post(
  "/api/teams",
  upload.single("payment"),
  async (req, res, next) => {
    try {
      const { teamName, scrimKey } = req.body || {};

      if (
        typeof teamName !== "string" ||
        !teamName.trim() ||
        typeof scrimKey !== "string" ||
        !scrimKey.trim()
      ) {
        return res.status(400).json({
          error: "Team name and scrim are required."
        });
      }

      const scrim = await Scrim.findOne({
        key: scrimKey,
        active: true
      }).lean();

      if (!scrim) {
        return res.status(400).json({
          error: "This scrim is not available."
        });
      }

      const reserved = await Team.countDocuments({
        scrimKey,
        status: {
          $in: ["Confirmed", "Pending"]
        }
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
        message:
          "Booking request submitted. Save your private access code; room details appear only after admin approval.",
        teamId: team._id,
        accessCode
      });

    } catch (error) {
      next(error);
    }
  }
);

// ==============================
// CUSTOMER PRIVATE ROOM DETAILS
// ==============================

app.post("/api/my-rooms", async (req, res, next) => {
  try {
    const codes = Array.isArray(req.body?.accessCodes)
      ? req.body.accessCodes
          .filter(code =>
            typeof code === "string" &&
            /^[a-f0-9]{36}$/i.test(code)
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
      accessCode: {
        $in: codes
      }
    })
      .select("teamName scrimKey status")
      .lean();

    const approvedKeys = [
      ...new Set(
        bookings
          .filter(booking => booking.status === "Confirmed")
          .map(booking => booking.scrimKey)
      )
    ];

    const roomDocs = approvedKeys.length
      ? await Room.find({
          scrimKey: {
            $in: approvedKeys
          }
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

      const ready = Boolean(
        matchingRoom?.roomId &&
        matchingRoom?.password
      );

      return {
        teamName: booking.teamName,
        scrimKey: booking.scrimKey,
        status: booking.status,
        room: ready ? matchingRoom : null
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

// ==============================
// ADMIN PAYMENT SCREENSHOT
// ==============================

// Existing frontend can continue using paymentUrl
// from /api/admin/overview.
// This endpoint is also available for future image loading improvements.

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
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff"
      });

      res.send(imageBuffer);

    } catch (error) {
      next(error);
    }
  }
);

// ==============================
// ADMIN OVERVIEW
// ==============================

app.get(
  "/api/admin/overview",
  adminOnly,
  async (_req, res, next) => {
    try {
      const [teams, scrims, rooms, settings] =
        await Promise.all([
          Team.find()
            .select(
              "teamName scrimKey status createdAt paymentImage paymentMime"
            )
            .sort({ createdAt: -1 })
            .lean(),

          Scrim.find().lean(),

          Room.find().lean(),

          Settings.findOne().lean()
        ]);

      const feeMap = new Map(
        scrims.map(scrim => [
          scrim.key,
          scrim.entryFee || 0
        ])
      );

      let confirmed = 0;
      let pending = 0;
      let payments = 0;

      const adminTeams = teams.map(team => {
        if (team.status === "Confirmed") {
          confirmed++;
          payments += feeMap.get(team.scrimKey) || 0;
        }

        if (team.status === "Pending") {
          pending++;
        }

        return {
          id: team._id,
          teamName: team.teamName,
          scrimKey: team.scrimKey,
          status: team.status,
          createdAt: team.createdAt,
          hasPayment: Boolean(team.paymentImage),

          // Preserved for existing frontend compatibility
          paymentUrl: team.paymentImage
            ? `data:${team.paymentMime};base64,${team.paymentImage}`
            : ""
        };
      });

      res.json({
        teams: adminTeams,
        scrims,
        rooms,
        settings,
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
  }
);

// ==============================
// ADMIN CONFIRM / REJECT BOOKING
// ==============================

app.patch(
  "/api/admin/teams/:id",
  adminOnly,
  async (req, res, next) => {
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
        await Team.deleteOne({
          _id: team._id
        });

        return res.json({
          message: "Booking rejected and removed."
        });
      }

      if (status === "Confirmed" && team.status !== "Confirmed") {
        const scrim = await Scrim.findOne({
          key: team.scrimKey
        }).lean();

        const count = await Team.countDocuments({
          scrimKey: team.scrimKey,
          status: "Confirmed"
        });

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
  }
);

// ==============================
// ADMIN UPDATE SCRIM
// ==============================

app.patch(
  "/api/admin/scrims/:key",
  adminOnly,
  async (req, res, next) => {
    try {
      const {
        entryFee,
        totalSlots,
        active
      } = req.body || {};

      const update = {};

      if (
        entryFee !== undefined &&
        Number.isFinite(Number(entryFee)) &&
        Number(entryFee) >= 0
      ) {
        update.entryFee = Number(entryFee);
      }

      if (
        totalSlots !== undefined &&
        Number.isFinite(Number(totalSlots)) &&
        Number(totalSlots) >= 1 &&
        Number(totalSlots) <= 60
      ) {
        update.totalSlots = Number(totalSlots);
      }

      if (typeof active === "boolean") {
        update.active = active;
      }

      if (!Object.keys(update).length) {
        return res.status(400).json({
          error: "No valid settings provided."
        });
      }

      const scrim = await Scrim.findOneAndUpdate(
        {
          key: req.params.key
        },
        {
          $set: update
        },
        {
          new: true,
          runValidators: true
        }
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
  }
);

// ==============================
// ADMIN SAVE ROOM CREDENTIALS
// ==============================

app.patch(
  "/api/admin/rooms/:key",
  adminOnly,
  async (req, res, next) => {
    try {
      const { roomId, password } = req.body || {};
      const scrimKey = req.params.key;

      const scrimExists = await Scrim.exists({
        key: scrimKey
      });

      if (!scrimExists) {
        return res.status(404).json({
          error: "Room/time slot not found."
        });
      }

      const cleanRoomId = String(roomId || "").trim();
      const cleanPassword = String(password || "").trim();

      const room = await Room.findOneAndUpdate(
        {
          scrimKey
        },
        {
          $set: {
            roomId: cleanRoomId,
            password: cleanPassword,
            visibleFrom: new Date(),
            expiresAt: null
          },
          $setOnInsert: {
            scrimKey
          }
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
  }
);

// ==============================
// ADMIN UPDATE SETTINGS
// ==============================

app.patch(
  "/api/admin/settings",
  adminOnly,
  async (req, res, next) => {
    try {
      const {
        maps,
        currentMapIndex,
        mapDurationMinutes,
        notice,
        whatsapp
      } = req.body || {};

      const update
