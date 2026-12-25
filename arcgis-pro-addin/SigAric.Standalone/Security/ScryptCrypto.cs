using System.Security.Cryptography;
using System.Text;

namespace SigAric.Standalone.Security;

/// <summary>
/// Implémentation autonome RFC 7914 (scrypt N=16384, r=8, p=1, dkLen=64)
/// 100 % compatible octet par octet avec crypto.scryptSync(password, salt, 64) de Node.js.
/// Aucun mot de passe en clair n'est jamais stocké ni comparé de façon non constante.
/// </summary>
public static class ScryptCrypto
{
    private const int DefaultN = 16384;
    private const int DefaultR = 8;
    private const int DefaultP = 1;
    private const int DefaultDkLen = 64;

    public static (string SaltHex, string HashHex) HashPassword(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = DeriveKey(Encoding.UTF8.GetBytes(password), salt, DefaultN, DefaultR, DefaultP, DefaultDkLen);
        return (Convert.ToHexString(salt).ToLowerInvariant(), Convert.ToHexString(hash).ToLowerInvariant());
    }

    public static bool VerifyPassword(string candidatePassword, string saltHex, string hashHex)
    {
        if (string.IsNullOrEmpty(candidatePassword) || string.IsNullOrWhiteSpace(saltHex) || string.IsNullOrWhiteSpace(hashHex))
            return false;

        try
        {
            var salt = Convert.FromHexString(saltHex.Trim());
            var expected = Convert.FromHexString(hashHex.Trim());
            var derived = DeriveKey(Encoding.UTF8.GetBytes(candidatePassword), salt, DefaultN, DefaultR, DefaultP, expected.Length);
            return CryptographicOperations.FixedTimeEquals(derived, expected);
        }
        catch
        {
            return false;
        }
    }

    private static byte[] DeriveKey(byte[] password, byte[] salt, int n, int r, int p, int dkLen)
    {
        var blockSize = 128 * r;
        var b = Pbkdf2Sha256(password, salt, 1, p * blockSize);
        var v = new uint[n * 32 * r];
        var xy = new uint[64 * r];
        var x = new uint[32 * r];

        for (var i = 0; i < p; i++)
        {
            var offset = i * blockSize;
            for (var j = 0; j < 32 * r; j++)
                x[j] = BitConverter.ToUInt32(b, offset + j * 4);

            Smix(x, r, n, v, xy);

            for (var j = 0; j < 32 * r; j++)
            {
                var bytes = BitConverter.GetBytes(x[j]);
                Buffer.BlockCopy(bytes, 0, b, offset + j * 4, 4);
            }
        }

        return Pbkdf2Sha256(password, b, 1, dkLen);
    }

    private static byte[] Pbkdf2Sha256(byte[] password, byte[] salt, int iterations, int outputLen)
    {
        using var kdf = new Rfc2898DeriveBytes(password, salt, iterations, HashAlgorithmName.SHA256);
        return kdf.GetBytes(outputLen);
    }

    private static void Smix(uint[] x, int r, int n, uint[] v, uint[] xy)
    {
        var len = 32 * r;
        for (var i = 0; i < n; i++)
        {
            Array.Copy(x, 0, v, i * len, len);
            BlockMix(x, r, xy);
        }

        for (var i = 0; i < n; i++)
        {
            var j = (int)(x[(2 * r - 1) * 16] & (uint)(n - 1));
            var vOffset = j * len;
            for (var k = 0; k < len; k++)
                x[k] ^= v[vOffset + k];
            BlockMix(x, r, xy);
        }
    }

    private static void BlockMix(uint[] b, int r, uint[] xy)
    {
        var len = 32 * r;
        var x = new uint[16];
        Array.Copy(b, (2 * r - 1) * 16, x, 0, 16);

        for (var i = 0; i < 2 * r; i++)
        {
            var offset = i * 16;
            for (var j = 0; j < 16; j++)
                x[j] ^= b[offset + j];

            Salsa208Core(x);

            var dest = (i % 2 == 0) ? (i / 2) * 16 : (r + i / 2) * 16;
            Array.Copy(x, 0, xy, dest, 16);
        }

        Array.Copy(xy, 0, b, 0, len);
    }

    private static void Salsa208Core(uint[] b)
    {
        var x = new uint[16];
        Array.Copy(b, x, 16);

        for (var i = 8; i > 0; i -= 2)
        {
            x[4] ^= Rotl(x[0] + x[12], 7);
            x[8] ^= Rotl(x[4] + x[0], 9);
            x[12] ^= Rotl(x[8] + x[4], 13);
            x[0] ^= Rotl(x[12] + x[8], 18);

            x[9] ^= Rotl(x[5] + x[1], 7);
            x[13] ^= Rotl(x[9] + x[5], 9);
            x[1] ^= Rotl(x[13] + x[9], 13);
            x[5] ^= Rotl(x[1] + x[13], 18);

            x[14] ^= Rotl(x[10] + x[6], 7);
            x[2] ^= Rotl(x[14] + x[10], 9);
            x[6] ^= Rotl(x[2] + x[14], 13);
            x[10] ^= Rotl(x[6] + x[2], 18);

            x[3] ^= Rotl(x[15] + x[11], 7);
            x[7] ^= Rotl(x[3] + x[15], 9);
            x[11] ^= Rotl(x[7] + x[3], 13);
            x[15] ^= Rotl(x[11] + x[7], 18);

            x[1] ^= Rotl(x[0] + x[3], 7);
            x[2] ^= Rotl(x[1] + x[0], 9);
            x[3] ^= Rotl(x[2] + x[1], 13);
            x[0] ^= Rotl(x[3] + x[2], 18);

            x[6] ^= Rotl(x[5] + x[4], 7);
            x[7] ^= Rotl(x[6] + x[5], 9);
            x[4] ^= Rotl(x[7] + x[6], 13);
            x[5] ^= Rotl(x[4] + x[7], 18);

            x[11] ^= Rotl(x[10] + x[9], 7);
            x[8] ^= Rotl(x[11] + x[10], 9);
            x[9] ^= Rotl(x[8] + x[11], 13);
            x[10] ^= Rotl(x[9] + x[8], 18);

            x[12] ^= Rotl(x[15] + x[14], 7);
            x[13] ^= Rotl(x[12] + x[15], 9);
            x[14] ^= Rotl(x[13] + x[12], 13);
            x[15] ^= Rotl(x[14] + x[13], 18);
        }

        for (var i = 0; i < 16; i++)
            b[i] += x[i];
    }

    private static uint Rotl(uint value, int shift) => (value << shift) | (value >> (32 - shift));
}
