require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const { checkRateLimit } = require("./middleware");
const adminRoutes = require("./admin");
const crypto = require("crypto");
const { Storage } = require('megajs');

// ---- PREVIEW LIBRARIES ----
const sharp = require("sharp");
const ffmpeg = require("fluent-ffmpeg");
if (require("ffmpeg-static")) {
  ffmpeg.setFfmpegPath(require("ffmpeg-static"));
}

const app = express();

// ====================================================================
// CORS & MIDDLEWARE
// ====================================================================
app.use(
  cors({
    origin: "*",
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "HEAD"],
    allowedHeaders: ["Content-Type", "Authorization", "x-auth-token", "Range", "Accept", "X-Requested-With"],
    exposedHeaders: ["Content-Range", "Accept-Ranges", "Content-Length"]
  })
);

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// ====================================================================
// DIRECTORY SETUP
// ====================================================================
const previewsDir = path.join(__dirname, "previews");
if (!fs.existsSync(previewsDir)) {
  fs.mkdirSync(previewsDir, { recursive: true });
}

const tmpDir = path.join(__dirname, "tmp");
if (!fs.existsSync(tmpDir)) {
  fs.mkdirSync(tmpDir, { recursive: true });
}

const upload = multer({ dest: tmpDir });

// ====================================================================
// SERVE PREVIEW IMAGES
// ====================================================================
app.use('/previews', express.static(previewsDir, {
  maxAge: '7d',
  etag: true,
  lastModified: true,
  setHeaders: (res, filepath) => {
    const ext = path.extname(filepath).toLowerCase();
    if (['.jpg', '.jpeg'].includes(ext)) {
      res.set('Content-Type', 'image/jpeg');
    } else if (ext === '.png') {
      res.set('Content-Type', 'image/png');
    }
    res.set('Cache-Control', 'public, max-age=604800');
    res.set('Access-Control-Allow-Origin', '*');
  }
}));

console.log(`✓ Preview serving configured for /previews`);

// ====================================================================
// SUPABASE CLIENT WITH VERIFICATION
// ====================================================================
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;

console.log("\n" + "=".repeat(70));
console.log("🔑 SUPABASE KEY CHECK");
console.log("=".repeat(70));

if (!SUPABASE_KEY) {
  console.error("❌ FATAL: SUPABASE_SERVICE_KEY not found in .env");
  process.exit(1);
}

try {
  const payload = JSON.parse(
    Buffer.from(SUPABASE_KEY.split('.')[1], 'base64').toString()
  );

  console.log(`Role: ${payload.role}`);
  console.log(`Project: ${payload.ref || 'N/A'}`);

  if (payload.role === 'service_role') {
    console.log("✅ Using SERVICE ROLE key - RLS BYPASSED");
  } else if (payload.role === 'anon') {
    console.error("❌ ERROR: Using ANON key - RLS WILL BE ENFORCED!");
    console.error("Fix: Get service_role key from Supabase Dashboard > Settings > API");
    process.exit(1);
  } else {
    console.warn(`⚠️  Unknown role: ${payload.role}`);
  }
} catch (e) {
  console.error("❌ Could not decode key");
}

console.log("=".repeat(70) + "\n");

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

// ====================================================================
// MEGA STORAGE - FIXED VERSION
// ====================================================================
const MEGA_EMAIL = process.env.MEGA_EMAIL;
const MEGA_PASSWORD = process.env.MEGA_PASSWORD;

let megaStorage = null;

async function initMega() {
  try {
    console.log('🔐 Connecting to MEGA...');

    megaStorage = await new Storage({
      email: MEGA_EMAIL,
      password: MEGA_PASSWORD,
      autoload: true
    }).ready;

    console.log('✅ MEGA storage initialized');

    // Safely check for storage info
    try {
      if (megaStorage.user && typeof megaStorage.user.space === 'object') {
        const usedGB = ((megaStorage.user.space.used || 0) / 1024 / 1024 / 1024).toFixed(2);
        const totalGB = ((megaStorage.user.space.total || 0) / 1024 / 1024 / 1024).toFixed(2);
        console.log(`📦 Storage: ${usedGB} GB used / ${totalGB} GB total`);
      } else if (megaStorage.mroot && typeof megaStorage.mroot.size === 'number') {
        console.log(`📦 Root folder size: ${(megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2)} GB`);
      } else {
        console.log('📦 MEGA storage ready (storage metrics not available)');
      }
    } catch (infoError) {
      console.log('📦 MEGA storage ready (could not fetch usage metrics)');
    }

    return megaStorage;
  } catch (error) {
    console.error('❌ MEGA initialization failed:', error.message);
    throw error;
  }
}

async function uploadToMega(filePath, filename) {
  try {
    if (!megaStorage) {
      await initMega();
    }

    console.log(`📤 Uploading to MEGA: ${filename}`);

    const fileBuffer = fs.readFileSync(filePath);

    const uploadedFile = await megaStorage.upload({
      name: filename,
      size: fileBuffer.length
    }, fileBuffer).complete;

    const publicLink = await uploadedFile.link();

    console.log(`✅ MEGA upload complete`);
    console.log(`   Link: ${publicLink.substring(0, 50)}...`);

    return {
      publicUrl: publicLink,
      fileId: uploadedFile.nodeId,
      size: fileBuffer.length
    };

  } catch (error) {
    console.error('❌ MEGA upload failed:', error.message);
    throw error;
  }
}

async function deleteFromMega(fileId) {
  try {
    if (!megaStorage) {
      await initMega();
    }

    const file = megaStorage.files[fileId];
    if (file) {
      await file.delete(true);
      console.log(`🗑️ Deleted from MEGA: ${fileId}`);
    }
  } catch (error) {
    console.error('⚠️ MEGA delete failed (non-critical):', error.message);
  }
}

// Initialize MEGA with better error handling
initMega().catch(err => {
  console.error('⚠️ MEGA initialization failed (will retry on first upload):', err.message);
});

console.log("ByteBikri server initializing...");

// ====================================================================
// LOGGING MIDDLEWARE
// ====================================================================
app.use((req, res, next) => {
  if (req.path.startsWith('/previews/')) {
    return next();
  }

  const timestamp = new Date().toISOString();
  console.log(`\n${"=".repeat(70)}`);
  console.log(`[${timestamp}] ${req.method} ${req.path}`);
  console.log(`   Full URL: ${req.originalUrl}`);
  const token = req.header("x-auth-token");
  if (token) {
    console.log(`   Token (first 30): ${token.substring(0, 30)}...`);
  } else {
    console.log(`   Token: NONE`);
  }
  console.log(`${"=".repeat(70)}\n`);
  next();
});

// ====================================================================
// AUTH MIDDLEWARE
// ====================================================================
async function authMiddleware(req, res, next) {
  const token = req.header("x-auth-token");

  if (!token) {
    console.log("Auth failed: No token provided");
    return res.status(401).json({
      error: "Auth token required",
      code: "NO_TOKEN"
    });
  }

  try {
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

    if (error) {
      console.error("Token verification failed:", error.message);

      if (error.message?.includes("expired") || error.message?.includes("JWT") || error.message?.includes("invalid")) {
        return res.status(401).json({
          error: "Token expired. Please login again.",
          code: "TOKEN_EXPIRED",
          requiresRelogin: true
        });
      }

      return res.status(401).json({
        error: "Invalid token",
        code: "INVALID_TOKEN"
      });
    }

    if (!user) {
      console.error("User not found for valid token");
      return res.status(401).json({
        error: "User not found",
        code: "USER_NOT_FOUND"
      });
    }

    const userId = user.id;

    const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(userId);

    if (userError) {
      console.error("Error fetching user data for middleware:", userError.message);
      return res.status(400).json({
        error: "User data not found.",
        code: "USER_DATA_ERROR"
      });
    }

    const userRole = userData.user.app_metadata.role || "user";

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .single();

    if (profile?.banned) {
      return res.status(403).json({
        error: "Account banned",
        code: "ACCOUNT_BANNED"
      });
    }

    const finalUser = {
      id: userId,
      ...(profile || {}),
      role: userRole,
    };

    req.user = finalUser;

    if (process.env.NODE_ENV !== 'production') {
      console.log(`✓ Auth success: User ${userId} (${userRole})`);
    }

    next();
  } catch (e) {
    console.error("Authentication Error:", e.message);
    return res.status(401).json({
      error: "Authentication failed",
      code: "AUTH_ERROR",
      details: e.message
    });
  }
}

// ====================================================================
// ADMIN CHECK MIDDLEWARE
// ====================================================================
function adminCheckMiddleware(req, res, next) {
  console.log("======================================================================");
  console.log("ADMIN CHECK MIDDLEWARE");
  console.log(`User Role: ${req.user?.role}`);
  console.log("======================================================================");

  if (!req.user || req.user.role !== "admin") {
    console.log("ADMIN CHECK FAILED");
    return res.status(403).json({
      ok: false,
      error: "Access Denied. Admin role required.",
      code: "NOT_ADMIN"
    });
  }

  console.log("ADMIN CHECK PASSED");
  next();
}

// ====================================================================
// TOKEN VALIDATION & REFRESH
// ====================================================================
app.get("/api/validate-token", authMiddleware, async (req, res) => {
  try {
    res.json({
      ok: true,
      valid: true,
      userId: req.user.id,
      role: req.user.role
    });
  } catch (e) {
    res.status(401).json({
      ok: false,
      valid: false,
      error: e.message,
      code: "VALIDATION_FAILED"
    });
  }
});

app.post("/api/refresh-token", async (req, res) => {
  try {
    const refreshToken = req.body.refreshToken;

    if (!refreshToken) {
      return res.status(401).json({
        error: "Refresh token required",
        code: "NO_REFRESH_TOKEN"
      });
    }

    const { data: refreshData, error: refreshError } = await supabaseAdmin.auth.refreshSession({
      refresh_token: refreshToken
    });

    if (refreshError || !refreshData.session) {
      console.error("Token refresh failed:", refreshError?.message);
      return res.status(401).json({
        error: "Token refresh failed. Please login again.",
        code: "REFRESH_FAILED",
        requiresRelogin: true
      });
    }

    return res.json({
      ok: true,
      token: refreshData.session.access_token,
      refreshToken: refreshData.session.refresh_token,
      expiresIn: refreshData.session.expires_in
    });

  } catch (e) {
    console.error("Token refresh error:", e);
    res.status(500).json({
      error: e.message,
      code: "REFRESH_ERROR"
    });
  }
});

app.get("/api/ping", authMiddleware, async (req, res) => {
  try {
    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      userId: req.user.id
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ====================================================================
// AUTH ROUTES
// ====================================================================
app.post("/api/signup", async (req, res) => {
  try {
    const { email, password } = req.body;

    const { data: userData, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (createError) {
      return res.status(400).json({
        error: createError.message,
        code: "SIGNUP_FAILED"
      });
    }

    const { data: sessionData, error: signInError } = await supabaseAdmin.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError || !sessionData.session) {
      console.error("Sign-in after creation failed:", signInError || "Session missing");
      return res.status(500).json({
        error: "User created, but failed to log in for session token.",
        code: "SESSION_FAILED"
      });
    }

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("is_profile_complete")
      .eq("id", userData.user.id)
      .single();

    const userRole = userData.user.app_metadata.role || "user";

    res.json({
      ok: true,
      userId: userData.user.id,
      token: sessionData.session.access_token,
      refreshToken: sessionData.session.refresh_token,
      expiresIn: sessionData.session.expires_in,
      isProfileComplete: profile?.is_profile_complete || false,
      user: {
        id: userData.user.id,
        email: userData.user.email,
        role: userRole,
      },
    });
  } catch (e) {
    console.error("Signup error:", e);
    res.status(500).json({
      error: e.message,
      code: "SIGNUP_ERROR"
    });
  }
});

app.post("/api/signin", async (req, res) => {
  try {
    const { email, password } = req.body;
    const { data, error } = await supabaseAdmin.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return res.status(400).json({
        error: error.message,
        code: "SIGNIN_FAILED"
      });
    }

    const { data: userData } = await supabaseAdmin.auth.admin.getUserById(data.user.id);
    const userRole = userData.user.app_metadata.role || "user";

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", data.user.id)
      .single();

    if (profile?.banned) {
      return res.status(403).json({
        error: "Account banned",
        code: "ACCOUNT_BANNED"
      });
    }

    res.json({
      ok: true,
      userId: data.user.id,
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresIn: data.session.expires_in,
      isProfileComplete: profile?.is_profile_complete || false,
      user: {
        id: data.user.id,
        email: data.user.email,
        role: userRole,
      },
    });
  } catch (e) {
    console.error("Signin error:", e);
    res.status(500).json({
      error: e.message,
      code: "SIGNIN_ERROR"
    });
  }
});

// ====================================================================
// PROFILE ROUTES
// ====================================================================
app.get("/api/profile/:userId", authMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;

    if (req.user.id !== userId) {
      return res.status(403).json({
        error: "Forbidden: You can only view your own profile.",
        code: "FORBIDDEN"
      });
    }

    const profile = req.user;

    const clientProfile = {
      id: profile.id,
      username: profile.username,
      phoneNumber: profile.phone_number,
      profilePicUrl: profile.profile_pic_url,
      is_profile_complete: profile.is_profile_complete,
    };

    res.json({
      ok: true,
      message: "Profile retrieved successfully.",
      profile: clientProfile,
    });
  } catch (e) {
    console.error("Fetch Profile Error:", e);
    res.status(500).json({
      error: e.message || "Failed to retrieve profile data.",
      code: "PROFILE_FETCH_ERROR"
    });
  }
});

app.post("/api/profile/complete", authMiddleware, upload.single("profilePic"), async (req, res) => {
  try {
    const userId = req.user.id;
    const { username, phoneNumber } = req.body;
    let profilePicUrl = null;

    if (!username || !phoneNumber) {
      if (req.file) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({
        error: "Username and Phone Number are required.",
        code: "MISSING_FIELDS"
      });
    }

    if (req.file) {
      const tempPath = req.file.path;
      const originalExtension = path.extname(req.file.originalname).toLowerCase();
      const newFileName = `${userId}_profile_${Date.now()}${originalExtension}`;
      const finalPath = path.join(previewsDir, newFileName);

      fs.renameSync(tempPath, finalPath);
      profilePicUrl = `/previews/${newFileName}`;
    }

    const updateData = {
      username: username,
      phone_number: phoneNumber,
      is_profile_complete: true,
    };
    if (profilePicUrl) {
      updateData.profile_pic_url = profilePicUrl;
    }

    const { data: updatedProfile, error } = await supabaseAdmin
      .from("profiles")
      .update(updateData)
      .eq("id", userId)
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({
          error: "Username is already taken.",
          code: "USERNAME_TAKEN"
        });
      }
      console.error("Supabase Profile Update Error:", error.message);
      return res.status(500).json({
        error: "Failed to update profile.",
        code: "UPDATE_FAILED"
      });
    }

    res.json({
      ok: true,
      message: "Profile updated successfully.",
      profile: updatedProfile
    });
  } catch (e) {
    console.error("Profile Complete Error:", e);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({
      error: e.message || "An unexpected server error occurred.",
      code: "SERVER_ERROR"
    });
  }
});

// ====================================================================
// UPLOAD TO MEGA
// ====================================================================
app.post("/api/upload", authMiddleware, upload.single("file"), async (req, res) => {
  let tempPath = null;
  let previewPath = null;

  try {
    if (!checkRateLimit(req.user.id, "upload")) {
      return res.status(429).json({
        error: "Rate limit reached",
        code: "RATE_LIMIT"
      });
    }

    const file = req.file;
    if (!file) {
      return res.status(400).json({
        error: "No file uploaded",
        code: "NO_FILE"
      });
    }

    tempPath = file.path;

    const fileSizeMB = file.size / (1024 * 1024);
    if (fileSizeMB > 100) {
      fs.unlinkSync(tempPath);
      return res.status(400).json({
        error: "File too large. Maximum 100MB allowed.",
        code: "FILE_TOO_LARGE"
      });
    }

    const channelId = req.body.channelId || null;
    const showInMarketplace = req.body.showInMarketplace !== 'false';

    if (channelId) {
      console.log(`📤 Upload to channel ${channelId} by user ${req.user.id}`);

      const { data: channel, error: channelError } = await supabaseAdmin
        .from("channels")
        .select("*")
        .eq("id", channelId)
        .single();

      if (channelError || !channel) {
        fs.unlinkSync(tempPath);
        return res.status(404).json({
          error: "Channel not found",
          code: "CHANNEL_NOT_FOUND"
        });
      }

      const isOwner = channel.owner_id === req.user.id;

      const { data: membership } = await supabaseAdmin
        .from("channel_members")
        .select("*")
        .eq("channel_id", channelId)
        .eq("user_id", req.user.id)
        .single();

      const isMember = !!membership;

      if (!isOwner && !isMember) {
        fs.unlinkSync(tempPath);
        return res.status(403).json({
          error: "You must be a member to upload to this channel",
          code: "NOT_CHANNEL_MEMBER"
        });
      }

      console.log(`✅ Upload permission granted (owner: ${isOwner}, member: ${isMember})`);
    }

    const fileHash = crypto.createHash("sha256").update(fs.readFileSync(tempPath)).digest("hex");

    let ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype.toLowerCase();

    if (!ext || ext === '.' || ext === '.bin') {
      if (mime.includes('image/jpeg')) ext = '.jpg';
      else if (mime.includes('image/png')) ext = '.png';
      else if (mime.includes('image/webp')) ext = '.webp';
      else if (mime.includes('video/mp4')) ext = '.mp4';
      else if (mime.includes('video/quicktime')) ext = '.mov';
      else ext = '.bin';
    }

    const finalFilename = `${fileHash}${ext}`;

    const previewFilename = `preview_${fileHash}${ext === ".mp4" ? ".jpg" : ext}`;
    previewPath = path.join(previewsDir, previewFilename);
    let previewUrl = `/previews/${previewFilename}`;

    try {
      if ([".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
        await sharp(tempPath)
          .resize(300, 300, { fit: "cover", withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toFile(previewPath);

        console.log(`📸 Preview created: ${previewFilename}`);
      } else if ([".mp4", ".mov", ".mkv", ".avi"].includes(ext)) {
        await new Promise((resolve, reject) => {
          ffmpeg(tempPath)
            .on("end", resolve)
            .on("error", reject)
            .screenshots({
              count: 1,
              folder: previewsDir,
              filename: previewFilename,
              size: "300x300",
            });
        });
        console.log(`🎬 Video preview created: ${previewFilename}`);
      }
    } catch (previewErr) {
      console.error("PREVIEW FAILED:", previewErr.message);
      previewUrl = null;
    }

    console.log(`📤 Starting MEGA upload for ${finalFilename}...`);

    const megaResult = await uploadToMega(tempPath, finalFilename);

    console.log(`✅ File uploaded to MEGA successfully`);

    fs.unlinkSync(tempPath);
    console.log(`🗑️ Deleted temp file: ${path.basename(tempPath)}`);

    const { data, error } = await supabaseAdmin
      .from("assets")
      .insert([
        {
          owner_id: req.user.id,
          creator_id: req.user.id,
          title: req.body.title || file.originalname,
          name: file.originalname,
          file_url: megaResult.publicUrl,
          preview_url: previewUrl,
          mega_file_id: megaResult.fileId,
          magnet_uri: null,
          info_hash: null,
          file_size: megaResult.size,
          price_coins: parseInt(req.body.price_coins || 10),
          price: parseInt(req.body.price_coins || 10),
          type: req.body.type || "small",
          flagged: false,
          channel_id: channelId,
          show_in_marketplace: showInMarketplace,
          like_count: 0,
          view_count: 0,
          popularity_score: 0
        },
      ])
      .select()
      .single();

    if (error) {
      console.error("DB INSERT ERROR:", error);

      try {
        await deleteFromMega(megaResult.fileId);
      } catch (cleanupErr) {
        console.error("Cleanup failed:", cleanupErr);
      }

      return res.status(500).json({
        error: error.message,
        code: "DB_ERROR"
      });
    }

    console.log(`✅ Asset saved to DB: ${data.id}`);
    console.log(`🌐 Content available at MEGA`);

    res.json({
      ok: true,
      asset: data,
      megaUrl: megaResult.publicUrl
    });

  } catch (e) {
    console.error("UPLOAD CRASH:", e);

    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
    if (previewPath && fs.existsSync(previewPath)) {
      fs.unlinkSync(previewPath);
    }

    return res.status(500).json({
      error: e.message,
      code: "UPLOAD_ERROR"
    });
  }
});

// ====================================================================
// UPDATE ASSET
// ====================================================================
app.put("/api/assets/:id", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { title, price_coins } = req.body;
    const userId = req.user.id;

    console.log(`✏️ User ${userId} updating asset ${id}`);

    const { data: asset, error: fetchError } = await supabaseAdmin
      .from("assets")
      .select("*")
      .eq("id", id)
      .single();

    if (fetchError || !asset) {
      return res.status(404).json({
        error: "Asset not found",
        code: "NOT_FOUND"
      });
    }

    if (asset.owner_id !== userId && req.user.role !== "admin") {
      return res.status(403).json({
        error: "Not authorized to update this asset",
        code: "FORBIDDEN"
      });
    }

    if (!title || title.trim() === '') {
      return res.status(400).json({
        error: "Title cannot be empty",
        code: "INVALID_TITLE"
      });
    }

    const priceValue = parseInt(price_coins);
    if (isNaN(priceValue) || priceValue < 0) {
      return res.status(400).json({
        error: "Invalid price value",
        code: "INVALID_PRICE"
      });
    }

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("assets")
      .update({
        title: title.trim(),
        price_coins: priceValue,
        price: priceValue
      })
      .eq("id", id)
      .select()
      .single();

    if (updateError) {
      console.error("❌ Update error:", updateError);
      return res.status(500).json({
        error: updateError.message,
        code: "UPDATE_FAILED"
      });
    }

    console.log(`✅ Asset ${id} updated: "${updated.title}" - ${updated.price_coins} coins`);

    res.json({
      ok: true,
      message: "Asset updated successfully",
      asset: updated
    });
  } catch (e) {
    console.error("❌ Update asset error:", e);
    res.status(500).json({
      error: e.message,
      code: "UPDATE_ERROR"
    });
  }
});

// ====================================================================
// FETCH USER'S ASSETS
// ====================================================================
app.get("/api/users/:userId/assets", authMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;
    const requesterId = req.user.id;

    console.log(`📂 Fetching assets for user ${userId} (requested by ${requesterId})`);

    if (userId !== requesterId && req.user.role !== "admin") {
      return res.status(403).json({
        error: "You can only view your own assets",
        code: "FORBIDDEN"
      });
    }

    const { data: assets, error } = await supabaseAdmin
      .from("assets")
      .select("*")
      .eq("owner_id", userId)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("❌ Fetch user assets error:", error);
      return res.status(500).json({
        error: error.message,
        code: "FETCH_FAILED"
      });
    }

    const assetsWithStats = await Promise.all(
      assets.map(async (asset) => {
        const { count: purchaseCount } = await supabaseAdmin
          .from("purchases")
          .select("*", { count: 'exact', head: true })
          .eq("asset_id", asset.id);

        const { data: purchases } = await supabaseAdmin
          .from("purchases")
          .select("coins_spent")
          .eq("asset_id", asset.id);

        const totalRevenue = purchases?.reduce((sum, p) => sum + parseInt(p.coins_spent || 0), 0) || 0;

        return {
          ...asset,
          purchaseCount: purchaseCount || 0,
          totalRevenue: totalRevenue,
          unlocked: true
        };
      })
    );

    console.log(`✅ Found ${assetsWithStats.length} assets for user ${userId}`);

    res.json(assetsWithStats);
  } catch (e) {
    console.error("❌ Fetch user assets error:", e);
    res.status(500).json({
      error: e.message,
      code: "FETCH_USER_ASSETS_ERROR"
    });
  }
});

// ====================================================================
// DELETE ASSET
// ====================================================================
app.delete("/api/assets/:id", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    const { data: asset, error: fetchError } = await supabaseAdmin
      .from("assets")
      .select("*")
      .eq("id", id)
      .single();

    if (fetchError || !asset) {
      return res.status(404).json({
        error: "Asset not found",
        code: "NOT_FOUND"
      });
    }

    if (asset.owner_id !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({
        error: "You can only delete your own assets",
        code: "FORBIDDEN"
      });
    }

    const { error: deleteError } = await supabaseAdmin
      .from("assets")
      .delete()
      .eq("id", id);

    if (deleteError) {
      return res.status(500).json({
        error: deleteError.message,
        code: "DELETE_FAILED"
      });
    }

    if (asset.preview_url) {
      const previewPath = path.join(previewsDir, path.basename(asset.preview_url));
      if (fs.existsSync(previewPath)) {
        fs.unlinkSync(previewPath);
        console.log(`🗑️ Deleted preview: ${path.basename(previewPath)}`);
      }
    }

    if (asset.mega_file_id) {
      await deleteFromMega(asset.mega_file_id);
      console.log(`✅ Deleted from MEGA: ${asset.mega_file_id}`);
    }

    console.log(`✅ Asset deleted: ${id}`);

    res.json({ ok: true, message: "Asset deleted successfully" });
  } catch (e) {
    console.error("DELETE ASSET ERROR:", e);
    res.status(500).json({
      error: e.message,
      code: "DELETE_ERROR"
    });
  }
});

// ====================================================================
// GET ALL ASSETS
// ====================================================================
app.get("/api/assets", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const marketplaceOnly = req.query.marketplace === 'true';

    let query = supabaseAdmin
      .from("assets")
      .select("*")
      .order("created_at", { ascending: false });

    if (marketplaceOnly) {
      query = query.eq("show_in_marketplace", true);
    }

    query = query.range(offset, offset + limit - 1);

    const [
      { data: assets, error },
      { data: memberships },
      { data: purchases },
      { data: likes }
    ] = await Promise.all([
      query,

      supabaseAdmin
        .from("channel_members")
        .select("channel_id")
        .eq("user_id", userId),

      supabaseAdmin
        .from("purchases")
        .select("asset_id")
        .eq("buyer_id", userId),

      supabaseAdmin
        .from("asset_likes")
        .select("asset_id")
        .eq("user_id", userId)
    ]);

    if (error) {
      return res.status(500).json({
        error: error.message,
        code: "FETCH_FAILED"
      });
    }

    const userChannelIds = new Set(memberships?.map(m => m.channel_id) || []);
    const purchasedAssetIds = new Set(purchases?.map(p => p.asset_id) || []);
    const likedAssetIds = new Set(likes?.map(l => l.asset_id) || []);

    const channelIds = [...new Set(assets.map(a => a.channel_id).filter(Boolean))];
    const { data: channels } = channelIds.length > 0
      ? await supabaseAdmin
          .from("channels")
          .select("id, is_private, owner_id")
          .in("id", channelIds)
      : { data: [] };

    const channelMap = {};
    channels?.forEach(ch => {
      channelMap[ch.id] = ch;
    });

    const filteredAssets = assets.filter(asset => {
      if (!asset.channel_id) return true;

      const channel = channelMap[asset.channel_id];
      if (!channel) return false;
      if (asset.owner_id === userId) return true;
      if (channel.owner_id === userId) return true;
      if (!channel.is_private) return true;

      return userChannelIds.has(asset.channel_id);
    });

    const assetsWithStatus = filteredAssets.map(a => ({
      ...a,
      unlocked: purchasedAssetIds.has(a.id) || a.owner_id === userId,
      liked: likedAssetIds.has(a.id)
    }));

    console.log(`✅ User ${userId} loaded ${assetsWithStatus.length} assets`);

    res.setHeader('Cache-Control', 'private, max-age=30');

    res.json({
      assets: assetsWithStatus,
      total: assetsWithStatus.length,
      hasMore: assets.length === limit
    });
  } catch (e) {
    console.error("Assets fetch error:", e);
    res.status(500).json({
      error: e.message,
      code: "ASSETS_ERROR"
    });
  }
});

// ====================================================================
// LIKE/UNLIKE ASSET
// ====================================================================
app.post("/api/assets/:id/like", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: existingLike } = await supabaseAdmin
      .from("asset_likes")
      .select("*")
      .eq("asset_id", id)
      .eq("user_id", userId)
      .single();

    if (existingLike) {
      const { error } = await supabaseAdmin
        .from("asset_likes")
        .delete()
        .eq("asset_id", id)
        .eq("user_id", userId);

      if (error) throw error;

      console.log(`👎 User ${userId} unliked asset ${id}`);

      return res.json({
        ok: true,
        liked: false,
        message: "Unliked"
      });
    } else {
      const { error } = await supabaseAdmin
        .from("asset_likes")
        .insert([{
          asset_id: id,
          user_id: userId
        }]);

      if (error) throw error;

      try {
        await supabaseAdmin.rpc('calculate_popularity', { asset_id: id });
      } catch (rpcError) {
        console.error("Popularity calc error:", rpcError);
      }

      console.log(`❤️ User ${userId} liked asset ${id}`);

      return res.json({
        ok: true,
        liked: true,
        message: "Liked"
      });
    }
  } catch (e) {
    console.error("Like error:", e);
    res.status(500).json({
      error: e.message,
      code: "LIKE_ERROR"
    });
  }
});

// ====================================================================
// GET LIKE STATUS
// ====================================================================
app.get("/api/assets/:id/like-status", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: like } = await supabaseAdmin
      .from("asset_likes")
      .select("*")
      .eq("asset_id", id)
      .eq("user_id", userId)
      .single();

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select("like_count")
      .eq("id", id)
      .single();

    res.json({
      ok: true,
      liked: !!like,
      likeCount: asset?.like_count || 0
    });
  } catch (e) {
    res.status(500).json({
      error: e.message,
      code: "LIKE_STATUS_ERROR"
    });
  }
});

// ====================================================================
// TOGGLE MARKETPLACE VISIBILITY
// ====================================================================
app.put("/api/assets/:id/marketplace", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { showInMarketplace } = req.body;
    const userId = req.user.id;

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select("owner_id")
      .eq("id", id)
      .single();

    if (!asset || (asset.owner_id !== userId && req.user.role !== 'admin')) {
      return res.status(403).json({
        error: "Not authorized",
        code: "FORBIDDEN"
      });
    }

    const { error } = await supabaseAdmin
      .from("assets")
      .update({ show_in_marketplace: showInMarketplace })
      .eq("id", id);

    if (error) throw error;

    console.log(`✅ Asset ${id} marketplace: ${showInMarketplace}`);

    res.json({
      ok: true,
      showInMarketplace
    });
  } catch (e) {
    console.error("Marketplace toggle error:", e);
    res.status(500).json({
      error: e.message,
      code: "MARKETPLACE_ERROR"
    });
  }
});

// ====================================================================
// CHANNEL AUTO-MARKETPLACE SETTINGS
// ====================================================================
app.put("/api/channels/:channelId/auto-marketplace", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const { autoMarketplace, popularityThreshold } = req.body;
    const userId = req.user.id;

    const { data: channel } = await supabaseAdmin
      .from("channels")
      .select("owner_id")
      .eq("id", channelId)
      .single();

    if (!channel || channel.owner_id !== userId) {
      return res.status(403).json({
        error: "Only channel owner can update settings",
        code: "FORBIDDEN"
      });
    }

    const updates = {};
    if (autoMarketplace !== undefined) updates.auto_marketplace = autoMarketplace;
    if (popularityThreshold !== undefined) updates.popularity_threshold = parseInt(popularityThreshold);

    const { error } = await supabaseAdmin
      .from("channels")
      .update(updates)
      .eq("id", channelId);

    if (error) throw error;

    if (autoMarketplace) {
      await supabaseAdmin
        .from("assets")
        .update({ show_in_marketplace: true })
        .eq("channel_id", channelId)
        .gte("popularity_score", updates.popularity_threshold || 10);
    }

    console.log(`✅ Channel ${channelId} auto-marketplace: ${autoMarketplace}`);

    res.json({
      ok: true,
      autoMarketplace: updates.auto_marketplace,
      popularityThreshold: updates.popularity_threshold
    });
  } catch (e) {
    console.error("Auto-marketplace error:", e);
    res.status(500).json({
      error: e.message,
      code: "AUTO_MARKETPLACE_ERROR"
    });
  }
});

// ====================================================================
// TRACK ASSET VIEW
// ====================================================================
app.post("/api/assets/:id/view", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    await supabaseAdmin
      .from("asset_views")
      .insert([{
        asset_id: id,
        user_id: userId
      }]);

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select("view_count")
      .eq("id", id)
      .single();

    await supabaseAdmin
      .from("assets")
      .update({ view_count: (asset?.view_count || 0) + 1 })
      .eq("id", id);

    try {
      await supabaseAdmin.rpc('calculate_popularity', { asset_id: id });
    } catch (rpcError) {
      console.error("Popularity calc error:", rpcError);
    }

    res.json({ ok: true });
  } catch (e) {
    console.error("View tracking error:", e);
    res.json({ ok: true });
  }
});

// ====================================================================
// VIEW CONTENT
// ====================================================================
app.get("/api/assets/:id/view-content", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    console.log(`🎬 User ${userId} requesting to view asset ${id}`);

    const { data: asset, error: assetError } = await supabaseAdmin
      .from("assets")
      .select("*")
      .eq("id", id)
      .single();

    if (assetError || !asset) {
      console.error(`❌ Asset ${id} not found:`, assetError?.message);
      return res.status(404).json({
        ok: false,
        canView: false,
        error: "Asset not found",
        code: "NOT_FOUND"
      });
    }

    const isOwner = asset.owner_id === userId;

    const { data: purchase } = await supabaseAdmin
      .from("purchases")
      .select("*")
      .eq("asset_id", id)
      .eq("buyer_id", userId)
      .single();

    const hasPurchased = !!purchase;
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !hasPurchased && !isAdmin) {
      console.log(`⛔ User ${userId} has not purchased asset ${id}`);
      return res.status(403).json({
        ok: false,
        canView: false,
        error: "You must purchase this content to view it",
        code: "NOT_PURCHASED"
      });
    }

    supabaseAdmin
      .from("asset_views")
      .insert([{ asset_id: id, user_id: userId }])
      .then(() => console.log(`👁️ View tracked for asset ${id}`))
      .catch((err) => console.log(`⚠️ View tracking failed: ${err.message}`));

    console.log(`✅ User ${userId} granted access to view asset ${id}`);

    res.json({
      ok: true,
      canView: true,
      asset: {
        id: asset.id,
        title: asset.title,
        name: asset.name,
        file_url: asset.file_url,
        preview_url: asset.preview_url,
        file_size: asset.file_size,
        type: asset.type,
        owner_id: asset.owner_id,
        like_count: asset.like_count || 0,
        view_count: asset.view_count || 0,
        popularity_score: asset.popularity_score || 0
      }
    });
  } catch (e) {
    console.error("❌ View content error:", e);
    res.status(500).json({
      ok: false,
      canView: false,
      error: e.message,
      code: "VIEW_ERROR"
    });
  }
});

// ====================================================================
// CHANNELS - ALL ROUTES
// ====================================================================
app.get("/api/channels", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    const [
      { data: allChannels, error },
      { data: memberships }
    ] = await Promise.all([
      supabaseAdmin
        .from("channels")
        .select("*")
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1),

      supabaseAdmin
        .from("channel_members")
        .select("channel_id")
        .eq("user_id", userId)
    ]);

    if (error) {
      return res.status(500).json({
        error: error.message,
        code: "FETCH_FAILED"
      });
    }

    const userChannelIds = new Set(memberships?.map(m => m.channel_id) || []);

    const visibleChannels = allChannels.filter(channel => {
      if (channel.owner_id === userId) return true;
      if (!channel.is_private) return true;
      return userChannelIds.has(channel.id);
    });

    console.log(`✅ Loaded ${visibleChannels.length} channels for user ${userId}`);

    res.setHeader('Cache-Control', 'private, max-age=60');

    res.json({
      channels: visibleChannels,
      total: visibleChannels.length,
      hasMore: allChannels.length === limit
    });
  } catch (e) {
    console.error("Fetch channels error:", e);
    res.status(500).json({
      error: e.message,
      code: "CHANNELS_ERROR"
    });
  }
});

app.get("/api/initial-data", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;

    console.log(`🚀 Loading initial data for user ${userId}`);

    const [
      { data: assets },
      { data: channels },
      { data: memberships },
      { data: purchases },
      { data: balance }
    ] = await Promise.all([
      supabaseAdmin
        .from("assets")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20),

      supabaseAdmin
        .from("channels")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20),

      supabaseAdmin
        .from("channel_members")
        .select("channel_id")
        .eq("user_id", userId),

      supabaseAdmin
        .from("purchases")
        .select("asset_id")
        .eq("buyer_id", userId),

      supabaseAdmin
        .from("coin_balances")
        .select("coins")
        .eq("user_id", userId)
        .single()
    ]);

    const userChannelIds = new Set(memberships?.map(m => m.channel_id) || []);
    const purchasedAssetIds = new Set(purchases?.map(p => p.asset_id) || []);

    const visibleChannels = channels?.filter(channel => {
      if (channel.owner_id === userId) return true;
      if (!channel.is_private) return true;
      return userChannelIds.has(channel.id);
    }) || [];

    const channelIds = [...new Set(assets?.map(a => a.channel_id).filter(Boolean) || [])];
    const { data: channelData } = channelIds.length > 0
      ? await supabaseAdmin
          .from("channels")
          .select("id, is_private, owner_id")
          .in("id", channelIds)
      : { data: [] };

    const channelMap = {};
    channelData?.forEach(ch => {
      channelMap[ch.id] = ch;
    });

    const visibleAssets = assets?.filter(asset => {
      if (!asset.channel_id) return true;
      const channel = channelMap[asset.channel_id];
      if (!channel) return false;
      if (asset.owner_id === userId) return true;
      if (channel.owner_id === userId) return true;
      if (!channel.is_private) return true;
      return userChannelIds.has(asset.channel_id);
    }).map(a => ({
      ...a,
      unlocked: purchasedAssetIds.has(a.id) || a.owner_id === userId,
    })) || [];

    console.log(`✅ Initial data loaded: ${visibleAssets.length} assets, ${visibleChannels.length} channels`);

    res.setHeader('Cache-Control', 'private, max-age=30');

    res.json({
      ok: true,
      assets: visibleAssets,
      channels: visibleChannels,
      coinBalance: parseInt(balance?.coins) || 0,
      loadedAt: new Date().toISOString()
    });
  } catch (e) {
    console.error("Initial data error:", e);
    res.status(500).json({
      error: e.message,
      code: "INITIAL_DATA_ERROR"
    });
  }
});

app.get("/api/channels/:channelId", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const userId = req.user.id;

    const { data: channel, error } = await supabaseAdmin
      .from("channels")
      .select("*")
      .eq("id", channelId)
      .single();

    if (error || !channel) {
      return res.status(404).json({
        error: "Channel not found",
        code: "NOT_FOUND"
      });
    }

    if (channel.is_private && channel.owner_id !== userId) {
      const { data: membership } = await supabaseAdmin
        .from("channel_members")
        .select("*")
        .eq("channel_id", channelId)
        .eq("user_id", userId)
        .single();

      if (!membership) {
        return res.status(403).json({
          error: "Access denied to private channel",
          code: "FORBIDDEN"
        });
      }
    }

    const { count: memberCount } = await supabaseAdmin
      .from("channel_members")
      .select("*", { count: 'exact', head: true })
      .eq("channel_id", channelId);

    const { count: assetCount } = await supabaseAdmin
      .from("assets")
      .select("*", { count: 'exact', head: true })
      .eq("channel_id", channelId);

    res.json({
      ok: true,
      channel: {
        ...channel,
        memberCount: memberCount || 0,
        assetCount: assetCount || 0,
        isOwner: channel.owner_id === userId
      }
    });
  } catch (e) {
    console.error("Get channel error:", e);
    res.status(500).json({
      error: e.message,
      code: "GET_CHANNEL_ERROR"
    });
  }
});

app.post("/api/channels", authMiddleware, async (req, res) => {
  try {
    const { title, description, joinRequirementCoins, isPrivate } = req.body;

    if (!title || title.trim() === '') {
      return res.status(400).json({
        error: "Channel title required",
        code: "MISSING_TITLE"
      });
    }

    console.log(`User ${req.user.id} creating channel: "${title}"`);

    const { data: channel, error } = await supabaseAdmin
      .from("channels")
      .insert([{
        owner_id: req.user.id,
        title: title.trim(),
        description: description || '',
        join_requirement_coins: parseInt(joinRequirementCoins) || 0,
        is_private: Boolean(isPrivate)
      }])
      .select()
      .single();

    if (error) {
      console.error("❌ Create channel error:", error);
      return res.status(500).json({
        error: error.message,
        code: "CREATE_FAILED"
      });
    }

    await supabaseAdmin
      .from("channel_members")
      .insert([{
        channel_id: channel.id,
        user_id: req.user.id
      }]);

    console.log(`✅ Channel created: ${channel.id} - "${channel.title}"`);

    res.json({
      ok: true,
      channel
    });
  } catch (e) {
    console.error("❌ Create channel exception:", e);
    res.status(500).json({
      error: e.message,
      code: "CREATE_ERROR"
    });
  }
});

app.put("/api/channels/:channelId", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const { title, description, joinRequirementCoins, isPrivate } = req.body;
    const userId = req.user.id;

    const { data: existingChannel, error: fetchError } = await supabaseAdmin
      .from("channels")
      .select("*")
      .eq("id", channelId)
      .single();

    if (fetchError || !existingChannel) {
      return res.status(404).json({
        error: "Channel not found",
        code: "NOT_FOUND"
      });
    }

    if (existingChannel.owner_id !== userId && req.user.role !== 'admin') {
      return res.status(403).json({
        error: "Only channel owner can update channel",
        code: "FORBIDDEN"
      });
    }

    const updates = {};
    if (title !== undefined && title.trim() !== '') {
      updates.title = title.trim();
    }
    if (description !== undefined) {
      updates.description = description;
    }
    if (joinRequirementCoins !== undefined) {
      updates.join_requirement_coins = parseInt(joinRequirementCoins) || 0;
    }
    if (isPrivate !== undefined) {
      updates.is_private = Boolean(isPrivate);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        error: "No fields to update",
        code: "NO_UPDATES"
      });
    }

    const { data: updatedChannel, error: updateError } = await supabaseAdmin
      .from("channels")
      .update(updates)
      .eq("id", channelId)
      .select()
      .single();

    if (updateError) {
      console.error("❌ Update error:", updateError);
      return res.status(500).json({
        error: updateError.message,
        code: "UPDATE_FAILED"
      });
    }

    console.log(`✅ Channel updated successfully - "${updatedChannel.title}"`);

    res.json({
      ok: true,
      message: "Channel updated successfully",
      channel: updatedChannel
    });
  } catch (e) {
    console.error("❌ Update channel exception:", e);
    res.status(500).json({
      error: e.message,
      code: "UPDATE_ERROR"
    });
  }
});

app.delete("/api/channels/:channelId", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const userId = req.user.id;

    const { data: channel, error: fetchError } = await supabaseAdmin
      .from("channels")
      .select("*")
      .eq("id", channelId)
      .single();

    if (fetchError || !channel) {
      return res.status(404).json({
        error: "Channel not found",
        code: "NOT_FOUND"
      });
    }

    if (channel.owner_id !== userId && req.user.role !== 'admin') {
      return res.status(403).json({
        error: "Only channel owner can delete channel",
        code: "FORBIDDEN"
      });
    }

    const { data: channelAssets } = await supabaseAdmin
      .from("assets")
      .select("id")
      .eq("channel_id", channelId);

    if (channelAssets && channelAssets.length > 0) {
      return res.status(400).json({
        error: `Cannot delete channel with ${channelAssets.length} assets. Delete all assets first.`,
        code: "HAS_ASSETS",
        assetCount: channelAssets.length
      });
    }

    await supabaseAdmin
      .from("channel_members")
      .delete()
      .eq("channel_id", channelId);

    await supabaseAdmin
      .from("channel_join_requests")
      .delete()
      .eq("channel_id", channelId);

    const { error: deleteError } = await supabaseAdmin
      .from("channels")
      .delete()
      .eq("id", channelId);

    if (deleteError) {
      console.error("❌ Delete error:", deleteError);
      return res.status(500).json({
        error: deleteError.message,
        code: "DELETE_FAILED"
      });
    }

    console.log(`✅ Channel deleted successfully`);

    res.json({
      ok: true,
      message: "Channel deleted successfully"
    });
  } catch (e) {
    console.error("❌ Delete channel exception:", e);
    res.status(500).json({
      error: e.message,
      code: "DELETE_ERROR"
    });
  }
});

app.post("/api/channels/:channelId/join", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const userId = req.user.id;

    console.log(`📥 User ${userId} requesting to join channel ${channelId}`);

    const { data: existingMember } = await supabaseAdmin
      .from("channel_members")
      .select("*")
      .eq("channel_id", channelId)
      .eq("user_id", userId)
      .single();

    if (existingMember) {
      return res.status(400).json({
        error: "Already a member",
        code: "ALREADY_MEMBER"
      });
    }

    const { data: channel } = await supabaseAdmin
      .from("channels")
      .select("*")
      .eq("id", channelId)
      .single();

    if (!channel) {
      return res.status(404).json({
        error: "Channel not found",
        code: "NOT_FOUND"
      });
    }

    const requiredCoins = parseInt(channel.join_requirement_coins) || 0;

    if (requiredCoins > 0) {
      const { data: balance } = await supabaseAdmin
        .from("coin_balances")
        .select("coins")
        .eq("user_id", userId)
        .single();

      const userCoins = parseInt(balance?.coins) || 0;

      if (userCoins < requiredCoins) {
        return res.status(400).json({
          error: `Insufficient coins. Need ${requiredCoins}, have ${userCoins}`,
          code: "INSUFFICIENT_COINS",
          required: requiredCoins,
          current: userCoins
        });
      }
    }

    if (!channel.is_private) {
      await supabaseAdmin
        .from("channel_members")
        .insert([{
          channel_id: channelId,
          user_id: userId
        }]);

      if (requiredCoins > 0) {
        const { data: balance } = await supabaseAdmin
          .from("coin_balances")
          .select("coins")
          .eq("user_id", userId)
          .single();

        const userCoins = parseInt(balance?.coins) || 0;

        await supabaseAdmin
          .from("coin_balances")
          .update({ coins: userCoins - requiredCoins })
          .eq("user_id", userId);

        const { data: ownerBalance } = await supabaseAdmin
          .from("coin_balances")
          .select("coins")
          .eq("user_id", channel.owner_id)
          .single();

        await supabaseAdmin
          .from("coin_balances")
          .upsert({
            user_id: channel.owner_id,
            coins: (parseInt(ownerBalance?.coins) || 0) + requiredCoins
          }, { onConflict: 'user_id' });

        console.log(`💰 Charged ${requiredCoins} coins for channel join`);
      }

      console.log(`✅ User ${userId} joined public channel ${channelId}`);

      return res.json({
        ok: true,
        message: requiredCoins > 0
          ? `Joined channel. ${requiredCoins} coins charged.`
          : "Joined channel successfully",
        approved: true,
        coinsCharged: requiredCoins
      });
    }

    await supabaseAdmin
      .from("channel_join_requests")
      .insert([{
        channel_id: channelId,
        user_id: userId,
        offered_coins: requiredCoins,
        approved: false
      }]);

    console.log(`✅ Join request created for user ${userId} → channel ${channelId}`);

    res.json({
      ok: true,
      message: requiredCoins > 0
        ? `Join request sent. ${requiredCoins} coins will be charged upon approval.`
        : "Join request sent. Waiting for approval.",
      approved: false,
      pendingCost: requiredCoins
    });
  } catch (e) {
    console.error("Join channel error:", e);
    res.status(500).json({
      error: e.message,
      code: "JOIN_ERROR"
    });
  }
});

app.get("/api/channels/:channelId/requests", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;

    const { data: channel } = await supabaseAdmin
      .from("channels")
      .select("owner_id")
      .eq("id", channelId)
      .single();

    if (!channel || channel.owner_id !== req.user.id) {
      return res.status(403).json({
        error: "Only channel owner can view requests",
        code: "FORBIDDEN"
      });
    }

    const { data: requests, error } = await supabaseAdmin
      .from("channel_join_requests")
      .select("*")
      .eq("channel_id", channelId)
      .eq("approved", false);

    if (error) {
      return res.status(500).json({
        error: error.message,
        code: "FETCH_FAILED"
      });
    }

    console.log(`✅ Found ${requests?.length || 0} pending requests for channel ${channelId}`);

    res.json(requests || []);
  } catch (e) {
    console.error("Get requests error:", e);
    res.status(500).json({
      error: e.message,
      code: "REQUESTS_ERROR"
    });
  }
});

app.post("/api/channels/:channelId/approve", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const { userId: requestUserId } = req.body;
    const ownerId = req.user.id;

    console.log(`✅ Owner ${ownerId} approving user ${requestUserId} for channel ${channelId}`);

    const { data: channel } = await supabaseAdmin
      .from("channels")
      .select("*")
      .eq("id", channelId)
      .single();

    if (!channel || channel.owner_id !== ownerId) {
      return res.status(403).json({
        error: "Only channel owner can approve members",
        code: "FORBIDDEN"
      });
    }

    const { data: request } = await supabaseAdmin
      .from("channel_join_requests")
      .select("*")
      .eq("channel_id", channelId)
      .eq("user_id", requestUserId)
      .single();

    if (!request) {
      return res.status(404).json({
        error: "Join request not found",
        code: "REQUEST_NOT_FOUND"
      });
    }

    const requiredCoins = parseInt(request.offered_coins) || 0;

    if (requiredCoins > 0) {
      const { data: balance } = await supabaseAdmin
        .from("coin_balances")
        .select("coins")
        .eq("user_id", requestUserId)
        .single();

      const userCoins = parseInt(balance?.coins) || 0;

      if (userCoins < requiredCoins) {
        return res.status(400).json({
          error: `User no longer has enough coins. Need ${requiredCoins}, have ${userCoins}`,
          code: "INSUFFICIENT_COINS"
        });
      }

      await supabaseAdmin
        .from("coin_balances")
        .update({ coins: userCoins - requiredCoins })
        .eq("user_id", requestUserId);

      const { data: ownerBalance } = await supabaseAdmin
        .from("coin_balances")
        .select("coins")
        .eq("user_id", ownerId)
        .single();

      await supabaseAdmin
        .from("coin_balances")
        .upsert({
          user_id: ownerId,
          coins: (parseInt(ownerBalance?.coins) || 0) + requiredCoins
        }, { onConflict: 'user_id' });

      console.log(`💰 Charged ${requiredCoins} coins for channel membership`);
    }

    await supabaseAdmin
      .from("channel_join_requests")
      .update({ approved: true, approved_at: new Date().toISOString() })
      .eq("channel_id", channelId)
      .eq("user_id", requestUserId);

    await supabaseAdmin
      .from("channel_members")
      .insert([{
        channel_id: channelId,
        user_id: requestUserId
      }]);

    console.log(`✅ User ${requestUserId} approved for channel ${channelId}`);

    res.json({
      ok: true,
      message: requiredCoins > 0
        ? `User approved. ${requiredCoins} coins received.`
        : "User approved successfully",
      coinsReceived: requiredCoins
    });
  } catch (e) {
    console.error("Approve error:", e);
    res.status(500).json({
      error: e.message,
      code: "APPROVE_ERROR"
    });
  }
});

app.get("/api/channels/:channelId/members", authMiddleware, async (req, res) => {
  try {
    const { channelId } = req.params;
    const userId = req.user.id;

    const { data: channel } = await supabaseAdmin
      .from("channels")
      .select("owner_id")
      .eq("id", channelId)
      .single();

    if (!channel || channel.owner_id !== userId) {
      return res.status(403).json({
        error: "Only channel owner can view members",
        code: "FORBIDDEN"
      });
    }

    const { data: members, error } = await supabaseAdmin
      .from("channel_members")
      .select("user_id")
      .eq("channel_id", channelId);

    if (error) {
      return res.status(500).json({
        error: error.message,
        code: "FETCH_FAILED"
      });
    }

    const userIds = members?.map(m => m.user_id) || [];
    console.log(`✅ Found ${userIds.length} members for channel ${channelId}`);

    res.json(userIds);
  } catch (e) {
    console.error("Get members error:", e);
    res.status(500).json({
      error: e.message,
      code: "MEMBERS_ERROR"
    });
  }
});

// ====================================================================
// COINS ROUTES
// ====================================================================
app.get("/api/coins/:userId", authMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;
    if (req.user.id !== userId && req.user.role !== "admin") {
      return res.status(403).json({
        error: "Forbidden",
        code: "FORBIDDEN"
      });
    }
    const { data, error } = await supabaseAdmin
      .from("coin_balances")
      .select("*")
      .eq("user_id", userId)
      .single();

    if (error) {
      return res.status(500).json({
        error: error.message,
        code: "FETCH_FAILED"
      });
    }
    res.json({ balance: parseInt(data?.coins) || 0 });
  } catch (e) {
    res.status(500).json({
      error: e.message,
      code: "COINS_ERROR"
    });
  }
});

app.post("/api/purchase", authMiddleware, async (req, res) => {
  try {
    const { assetId, coins } = req.body;
    if (!assetId || !coins) {
      return res.status(400).json({
        error: "Missing parameters",
        code: "MISSING_PARAMS"
      });
    }

    if (!checkRateLimit(req.user.id, "purchase")) {
      return res.status(429).json({
        error: "Rate limit exceeded",
        code: "RATE_LIMIT"
      });
    }

    const { data: balanceRow } = await supabaseAdmin
      .from("coin_balances")
      .select("*")
      .eq("user_id", req.user.id)
      .single();

    if (!balanceRow || parseInt(balanceRow.coins) < coins) {
      return res.status(400).json({
        ok: false,
        error: "Insufficient funds",
        code: "INSUFFICIENT_FUNDS"
      });
    }

    const bonus = Math.floor(coins * 0.05);

    await supabaseAdmin.from("purchases").insert([
      {
        buyer_id: req.user.id,
        profile_id: req.user.id,
        asset_id: assetId,
        coins_spent: coins,
      },
    ]);

    const newBuyerBalance = parseInt(balanceRow.coins) - coins + bonus;
    await supabaseAdmin
      .from("coin_balances")
      .update({ coins: newBuyerBalance })
      .eq("user_id", req.user.id);

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select("owner_id")
      .eq("id", assetId)
      .single();

    if (asset?.owner_id) {
      const { data: creatorBal } = await supabaseAdmin
        .from("coin_balances")
        .select("*")
        .eq("user_id", asset.owner_id)
        .single();

      const creatorCoins = parseInt(creatorBal?.coins || 0) + coins;
      await supabaseAdmin
        .from("coin_balances")
        .upsert(
          { user_id: asset.owner_id, coins: creatorCoins },
          { onConflict: ["user_id"] }
        );
    }

    return res.json({ ok: true, bonus });
  } catch (e) {
    res.status(500).json({
      error: e.message,
      code: "PURCHASE_ERROR"
    });
  }
});

app.post("/api/spend", authMiddleware, async (req, res) => {
  try {
    const { assetId, coins } = req.body;
    if (!assetId || !coins) {
      return res.status(400).json({
        error: "Missing params",
        code: "MISSING_PARAMS"
      });
    }

    if (!checkRateLimit(req.user.id, "purchase")) {
      return res.status(429).json({
        error: "Rate limit",
        code: "RATE_LIMIT"
      });
    }

    const { data: balanceRow } = await supabaseAdmin
      .from("coin_balances")
      .select("*")
      .eq("user_id", req.user.id)
      .single();

    if (!balanceRow || parseInt(balanceRow.coins) < coins) {
      return res.status(400).json({
        ok: false,
        error: "Insufficient funds",
        code: "INSUFFICIENT_FUNDS"
      });
    }

    const bonus = Math.floor(coins * 0.05);

    await supabaseAdmin.from("purchases").insert([
      {
        buyer_id: req.user.id,
        profile_id: req.user.id,
        asset_id: assetId,
        coins_spent: coins,
      },
    ]);

    const newBuyerBalance = parseInt(balanceRow.coins) - coins + bonus;
    await supabaseAdmin
      .from("coin_balances")
      .update({ coins: newBuyerBalance })
      .eq("user_id", req.user.id);

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select("owner_id")
      .eq("id", assetId)
      .single();

    if (asset?.owner_id) {
      const { data: creatorBal } = await supabaseAdmin
        .from("coin_balances")
        .select("*")
        .eq("user_id", asset.owner_id)
        .single();

      const creatorCoins = parseInt(creatorBal?.coins || 0) + coins;
      await supabaseAdmin
        .from("coin_balances")
        .upsert(
          { user_id: asset.owner_id, coins: creatorCoins },
          { onConflict: ["user_id"] }
        );
    }

    return res.json({ ok: true, bonus });
  } catch (e) {
    res.status(500).json({
      error: e.message,
      code: "SPEND_ERROR"
    });
  }
});

// ====================================================================
// DMCA ROUTES
// ====================================================================
app.post("/api/dmca/accept", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;

    console.log(`📝 User ${userId} accepting DMCA agreement`);

    const { data, error } = await supabaseAdmin
      .from("profiles")
      .update({
        dmca_accepted: true,
        dmca_accepted_at: new Date().toISOString()
      })
      .eq("id", userId)
      .select()
      .single();

    if (error) {
      console.error("❌ DMCA acceptance error:", error);
      return res.status(500).json({
        ok: false,
        error: error.message,
        code: "DMCA_UPDATE_FAILED"
      });
    }

    console.log(`✅ DMCA acceptance saved for user ${userId}`);

    res.json({
      ok: true,
      message: "DMCA agreement accepted",
      acceptedAt: data.dmca_accepted_at
    });
  } catch (e) {
    console.error("❌ DMCA acceptance error:", e);
    res.status(500).json({
      ok: false,
      error: e.message,
      code: "DMCA_ERROR"
    });
  }
});

app.get("/api/dmca/status", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;

    console.log(`🔍 Checking DMCA status for user ${userId}`);

    const { data: profile, error } = await supabaseAdmin
      .from("profiles")
      .select("dmca_accepted, dmca_accepted_at")
      .eq("id", userId)
      .single();

    if (error) {
      console.error("❌ DMCA status fetch error:", error);
      return res.status(500).json({
        ok: false,
        error: error.message,
        code: "FETCH_FAILED"
      });
    }

    const accepted = profile?.dmca_accepted || false;
    console.log(`✅ DMCA status for user ${userId}: ${accepted ? 'Accepted' : 'Not accepted'}`);

    res.json({
      ok: true,
      accepted: accepted,
      acceptedAt: profile?.dmca_accepted_at || null
    });
  } catch (e) {
    console.error("❌ DMCA status check error:", e);
    res.status(500).json({
      ok: false,
      error: e.message,
      code: "DMCA_STATUS_ERROR"
    });
  }
});

// ====================================================================
// ADMIN UTILITY
// ====================================================================
app.post("/api/admin/security-alert", async (req, res) => {
  try {
    const {
      userId,
      deviceId,
      attempts,
      reason,
      timestamp,
      deviceModel,
      androidVersion,
    } = req.body;

    console.log("🚨 SECURITY ALERT:", { userId, deviceId, attempts, reason });

    res.json({ ok: true, message: "Alert logged" });
  } catch (e) {
    res.status(500).json({
      error: e.message,
      code: "ALERT_ERROR"
    });
  }
});

// ====================================================================
// ADMIN ROUTES
// ====================================================================
app.use(
  "/api/admin",
  authMiddleware,
  adminCheckMiddleware,
  adminRoutes(supabaseAdmin)
);

console.log("Admin routes mounted at /api/admin");

// ====================================================================
// ERROR HANDLING MIDDLEWARE
// ====================================================================
app.use((err, req, res, next) => {
  console.error("❌ Unhandled Error:", err);
  res.status(500).json({
    error: "Internal server error",
    code: "INTERNAL_ERROR",
    message: err.message
  });
});

// ====================================================================
// 404 HANDLER
// ====================================================================
app.use((req, res) => {
  res.status(404).json({
    error: "Route not found",
    code: "NOT_FOUND",
    path: req.path
  });
});

// ====================================================================
// SERVER START
// ====================================================================
const PORT = process.env.PORT || 8080;
const HOST = "0.0.0.0";
app.listen(PORT, HOST, () => {
  console.log("\n" + "=".repeat(70));
  console.log(`✓ ByteBikri server running on ${HOST}:${PORT}`);
  console.log(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`✓ Storage: MEGA.nz (20GB free)`);
  console.log(`✓ Preview directory: ${previewsDir}`);
  console.log(`✓ Temp directory: ${tmpDir}`);
  console.log(`✓ Admin routes: /api/admin/*`);
  console.log(`✓ Auth routes: /api/signin, /api/signup`);
  console.log(`✓ Asset routes: /api/assets/*`);
  console.log(`✓ Channel routes: /api/channels/*`);
  console.log(`✓ DMCA routes: /api/dmca/*`);
  console.log("=".repeat(70) + "\n");
});
