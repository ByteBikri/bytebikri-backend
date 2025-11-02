/**
 * MEGA Storage Initialization - Fixed Version
 * 
 * This is a drop-in replacement for the initMega() function
 * that handles the undefined mroot.size error
 */

const { Storage } = require('megajs');

const MEGA_EMAIL = process.env.MEGA_EMAIL;
const MEGA_PASSWORD = process.env.MEGA_PASSWORD;

let megaStorage = null;

/**
 * Initialize MEGA storage with proper error handling
 * @returns {Promise<Storage>} Initialized MEGA storage instance
 */
async function initMega() {
  try {
    console.log('🔐 Connecting to MEGA...');

    // Validate credentials
    if (!MEGA_EMAIL || !MEGA_PASSWORD) {
      throw new Error('MEGA_EMAIL and MEGA_PASSWORD must be set in environment variables');
    }

    // Create and initialize storage
    const storage = new Storage({
      email: MEGA_EMAIL,
      password: MEGA_PASSWORD,
      autoload: true
    });

    // Wait for storage to be ready
    megaStorage = await storage.ready;

    console.log('✅ MEGA storage initialized');
    
    // Safely attempt to get storage info
    try {
      // Check if we can access storage information
      if (megaStorage.mroot) {
        // Try to get size if available
        const size = megaStorage.mroot.size;
        if (typeof size === 'number' && size > 0) {
          const sizeGB = (size / 1024 / 1024 / 1024).toFixed(2);
          console.log(`📦 Available space: ${sizeGB} GB`);
        } else {
          console.log('📦 MEGA storage ready');
        }
      } else {
        console.log('📦 MEGA storage ready (root folder info unavailable)');
      }
    } catch (infoError) {
      // Non-critical error - storage is still usable
      console.log('📦 MEGA storage ready (could not retrieve space info)');
    }

    return megaStorage;
  } catch (error) {
    console.error('❌ MEGA initialization failed:', error.message);
    
    // Provide helpful error messages
    if (error.message.includes('ELOGIN')) {
      console.error('   → Check your MEGA email and password');
    } else if (error.message.includes('ETOOMANY')) {
      console.error('   → Too many login attempts. Wait a few minutes and try again');
    } else if (error.message.includes('credentials')) {
      console.error('   → Set MEGA_EMAIL and MEGA_PASSWORD in your .env file');
    }
    
    throw error;
  }
}

/**
 * Upload a file to MEGA storage
 * @param {string} filePath - Local file path to upload
 * @param {string} filename - Desired filename in MEGA
 * @returns {Promise<{publicUrl: string, fileId: string, size: number}>}
 */
async function uploadToMega(filePath, filename) {
  try {
    // Ensure MEGA is initialized
    if (!megaStorage) {
      console.log('📡 MEGA not initialized, connecting now...');
      await initMega();
    }

    console.log(`📤 Uploading to MEGA: ${filename}`);

    const fs = require('fs');
    const fileBuffer = fs.readFileSync(filePath);

    // Upload file
    const uploadedFile = await megaStorage.upload({
      name: filename,
      size: fileBuffer.length
    }, fileBuffer).complete;

    // Get public link
    const publicLink = await uploadedFile.link();

    console.log(`✅ MEGA upload complete`);
    console.log(`   File: ${filename}`);
    console.log(`   Size: ${(fileBuffer.length / 1024 / 1024).toFixed(2)} MB`);
    console.log(`   Link: ${publicLink.substring(0, 50)}...`);

    return {
      publicUrl: publicLink,
      fileId: uploadedFile.nodeId,
      size: fileBuffer.length
    };

  } catch (error) {
    console.error('❌ MEGA upload failed:', error.message);
    
    // Provide helpful error messages
    if (error.message.includes('ESID')) {
      console.error('   → Session expired. Reconnecting...');
      megaStorage = null; // Force reconnection
      throw new Error('MEGA session expired. Please retry upload.');
    } else if (error.message.includes('EOVERQUOTA')) {
      console.error('   → Storage quota exceeded');
      throw new Error('MEGA storage quota exceeded');
    }
    
    throw error;
  }
}

/**
 * Delete a file from MEGA storage
 * @param {string} fileId - MEGA file node ID
 */
async function deleteFromMega(fileId) {
  try {
    if (!megaStorage) {
      console.log('⚠️ MEGA not initialized, cannot delete file');
      return;
    }

    const file = megaStorage.files[fileId];
    if (file) {
      await file.delete(true);
      console.log(`🗑️ Deleted from MEGA: ${fileId}`);
    } else {
      console.log(`⚠️ File not found in MEGA: ${fileId}`);
    }
  } catch (error) {
    console.error('⚠️ MEGA delete failed (non-critical):', error.message);
    // Don't throw - deletion failures shouldn't break the app
  }
}

/**
 * Check MEGA connection status
 * @returns {boolean} True if MEGA is connected and ready
 */
function isMegaReady() {
  return megaStorage !== null;
}

/**
 * Get MEGA storage statistics
 * @returns {Promise<{used: number, total: number, available: number}>}
 */
async function getMegaStats() {
  try {
    if (!megaStorage) {
      throw new Error('MEGA not initialized');
    }

    // This might not work with all MEGA accounts
    const used = megaStorage.mroot?.size || 0;
    const total = megaStorage.user?.quota || 0;
    const available = total - used;

    return {
      used,
      total,
      available,
      usedGB: (used / 1024 / 1024 / 1024).toFixed(2),
      totalGB: (total / 1024 / 1024 / 1024).toFixed(2),
      availableGB: (available / 1024 / 1024 / 1024).toFixed(2)
    };
  } catch (error) {
    console.error('Could not retrieve MEGA stats:', error.message);
    return null;
  }
}

// Export functions
module.exports = {
  initMega,
  uploadToMega,
  deleteFromMega,
  isMegaReady,
  getMegaStats
};

// Auto-initialize on module load (optional)
if (require.main !== module) {
  initMega()
    .then(() => console.log('✅ MEGA module ready'))
    .catch(err => {
      console.error('⚠️ MEGA initialization failed (will retry on first upload):', err.message);
      megaStorage = null;
    });
}
