import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import rateLimit from "express-rate-limit";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(",") || true }));
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }));

// Screenshot - Mobile pe bhi dikhega
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG or WEBP allowed"));
    }
    cb(null, true);
  },
});

// ---------- DATABASE ----------
mongoose.connect(process.env.MONGODB_URI || "mongodb://localhost:27017/shadowgrid")
  .then(() => console.log("MongoDB Connected"))
  .catch((e) => console.log("Mongo Error:", e.message));

const TIME_ORDER = { "3 PM": 1, "8 PM": 2, "10 PM": 3, "12 AM": 4 };

const scrimSchema = new mongoose.Schema({
  time: String,
  room: String,
  entryFee: { type: Number, default: 500 },
  totalSlots: { type: Number, default: 60 },
  roomId: { type: String, default: "" },
  password: { type: String, default: "" },
  map: { type: String, default: "Erangel" },
});
scrimSchema.index({ time: 1, room: 1 }, { unique: true });

const bookingSchema = new mongoose.Schema({
  teamName: { type: String, required: true },
  time: { type: String, required: true },
  room: { type: String, required: true },
  paymentScreenshot: { type: String, default: "" },
  status: { type: String, enum: ["Pending", "Confirmed", "Rejected"], default: "Pending" },
}, { timestamps: true });

const adminSchema = new mongoose.Schema({
  email: { type: String, unique: true },
  password: { type: String, required: true },
});

const settingSchema = new mongoose.Schema({
  key: { type: String, unique: true },
  value: { type: String, default: "" },
});

const Scrim = mongoose.model("Scrim", scrimSchema);
const Booking = mongoose.model("Booking", bookingSchema);
const Admin = mongoose.model("Admin", adminSchema);
const Setting = mongoose.model("Setting", settingSchema);

async function seedScrims() {
  const times = ["3 PM", "8 PM", "10 PM", "12 AM"];
  const rooms = ["Room 1", "Room 2"];
  for (const time of times) {
    for (const room of rooms) {
      await Scrim.updateOne({ time, room }, { $setOnInsert: { time, room } }, { upsert: true });
    }
  }
  const email = process.env.ADMIN_EMAIL || "admin@shadowgrid.com";
  const pass = process.env.ADMIN_PASSWORD || "admin123";
  const exists = await Admin.findOne({ email });
  if (!exists) {
    const hash = await bcrypt.hash(pass, 10);
    await Admin.create({ email, password: hash });
  }
}
seedScrims();

function authAdmin(req, res, next) {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "No token" });
  try {
    req.admin = jwt.verify(token, process.env.JWT_SECRET || "shadow-secret");
    next();
  } catch { return res.status(401).json({ error: "Invalid token" }); }
}

// ---------- PUBLIC ----------
app.get("/api/health", (_req, res) => res.json({ ok: true }));

// Home Page - 3, 8, 10, 12 sequence me
app.get("/api/scrims", async (_req, res) => {
  const scrims = await Scrim.find().lean();
  const bookings = await Booking.find().lean();
  const data = scrims.map((s) => {
    const list = bookings.filter((b) => b.time === s.time && b.room === s.room);
    return {
      ...s,
      confirmed: list.filter((b) => b.status === "Confirmed").length,
      pending: list.filter((b) => b.status === "Pending").length,
    };
  });
  data.sort((a, b) => (TIME_ORDER[a.time] - TIME_ORDER[b.time]) || a.room.localeCompare(b.room));
  res.json(data);
});

// Booking - Team Name + Time + Room + Screenshot
app.post("/api/book", upload.single("screenshot"), async (req, res) => {
  try {
    const { teamName, time, room } = req.body;
    if (!teamName || !time || !room) return res.status(400).json({ error: "Team Name, Time, Room zaroori hai" });

    const count = await Booking.countDocuments({ time, room, status: { $in: ["Pending", "Confirmed"] } });
    if (count >= 60) return res.status(400).json({ error: "All slots are full" });

    const already = await Booking.findOne({ teamName: teamName.trim(), time, room });
    if (already) return res.status(400).json({ error: "Is naam se is Room me pehle se booking hai" });

    let screenshot = "";
    if (req.file) {
      screenshot = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
    }

    const booking = await Booking.create({
      teamName: teamName.trim(),
      time, room,
      paymentScreenshot: screenshot,
      status: "Pending",
    });
    res.json({ success: true, message: "Booking submitted. Admin ke Confirm ka wait karo.", booking });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ⭐ TEAM NAME SE ROOM DETAILS - Team Name + Room ID + Password ek sath
// Sirf apne wale Room ka milega, doosre Room ka nahi
app.get("/api/my-room", async (req, res) => {
  try {
    const teamName = (req.query.teamName || "").trim();
    if (!teamName) return res.json({ rooms: [] });

    const bookings = await Booking.find({ teamName: { $regex: `^${teamName}$`, $options: "i" } }).lean();
    if (!bookings.length) return res.json({ rooms: [] });

    const rooms = [];
    for (const b of bookings) {
      if (b.status !== "Confirmed") {
        rooms.push({
          time: b.time,
          room: b.room,
          teamName: b.teamName,
          status: b.status,
          roomId: "",
          password: "",
          message: "Pending hai"
        });
        continue;
      }
      // Sirf usi Room ka ID nikalo jisme is team ne book kiya
      const scrim = await Scrim.findOne({ time: b.time, room: b.room }).lean();
      rooms.push({
        time: b.time,
        room: b.room,
        teamName: b.teamName,
        status: b.status,
        roomId: scrim?.roomId || "",
        password: scrim?.password || "",
        map: scrim?.map || "Erangel",
      });
    }
    res.json({ rooms });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/settings", async (_req, res) => {
  const all = await Setting.find().lean();
  const obj = {};
  all.forEach((s) => obj[s.key] = s.value);
  res.json(obj);
});

// ---------- ADMIN ----------
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  const admin = await Admin.findOne({ email });
  if (!admin) return res.status(401).json({ error: "Invalid login" });
  const ok = await bcrypt.compare(password, admin.password);
  if (!ok) return res.status(401).json({ error: "Invalid login" });
  const token = jwt.sign({ email }, process.env.JWT_SECRET || "shadow-secret", { expiresIn: "12h" });
  res.json({ token });
});

app.get("/api/admin/bookings", authAdmin, async (_req, res) => {
  const bookings = await Booking.find().sort({ createdAt: -1 }).lean();
  res.json(bookings);
});

app.post("/api/admin/confirm/:id", authAdmin, async (req, res) => {
  const b = await Booking.findByIdAndUpdate(req.params.id, { status: "Confirmed" }, { new: true });
  res.json(b);
});

app.post("/api/admin/reject/:id", authAdmin, async (req, res) => {
  await Booking.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

// Admin Room ID / Password set karega - Sirf usi Room ke liye
app.post("/api/admin/scrim-room", authAdmin, async (req, res) => {
  const { time, room, roomId, password, map } = req.body;
  const s = await Scrim.findOneAndUpdate({ time, room }, { roomId, password, map }, { new: true, upsert: true });
  res.json(s);
});

app.post("/api/admin/setting", authAdmin, async (req, res) => {
  const { key, value } = req.body;
  await Setting.updateOne({ key }, { value }, { upsert: true });
  res.json({ success: true });
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => console.log("Server running on", PORT));
export default app;
