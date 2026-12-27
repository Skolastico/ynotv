package pt.ynotv.tv;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** One foreground comparison on one socket. No human-entered key or account data. */
final class Pairing {
    private static final byte[] CONTEXT = "ynoTV pairing v2".getBytes(StandardCharsets.US_ASCII);
    private final Socket socket;
    private final CountDownLatch decision = new CountDownLatch(1);
    private final AtomicBoolean answered = new AtomicBoolean();
    private volatile boolean accepted;
    private volatile boolean cancelled;

    Pairing(Socket socket) { this.socket = socket; }

    void approve() {
        if (answered.compareAndSet(false, true)) {
            accepted = true;
            decision.countDown();
        }
    }

    void cancel() {
        cancelled = true;
        answered.set(true);
        decision.countDown();
        try { socket.close(); } catch (IOException ignored) { }
    }

    private static void put(byte[] out, int start, BigInteger coordinate) {
        byte[] raw = coordinate.toByteArray();
        int n = Math.min(32, raw.length);
        System.arraycopy(raw, raw.length - n, out, start + 32 - n, n);
    }

    private static BigInteger coordinate(byte[] point, int start) {
        return new BigInteger(1, Arrays.copyOfRange(point, start, start + 32));
    }

    // Commit before receiving the desktop point. Bind both keys and the nonce
    // to the HKDF-SHA256 transcript. The comparison never supplies key bytes.
    private static byte[] handshake(DataInputStream in, DataOutputStream out) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair pair = generator.generateKeyPair();
        ECPublicKey pub = (ECPublicKey) pair.getPublic();
        byte[] reveal = new byte[97];
        new SecureRandom().nextBytes(reveal);
        reveal[0] = 4;
        put(reveal, 1, pub.getW().getAffineX());
        put(reveal, 33, pub.getW().getAffineY());
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        hash.update(CONTEXT);
        out.writeBytes("YTP2");
        out.write(hash.digest(reveal));
        out.flush();
        byte[] desktop = new byte[65];
        in.readFully(desktop);
        if (desktop[0] != 4) throw new IOException();
        ECPoint point = new ECPoint(coordinate(desktop, 1), coordinate(desktop, 33));
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(pair.getPrivate());
        agreement.doPhase(KeyFactory.getInstance("EC")
                .generatePublic(new ECPublicKeySpec(point, pub.getParams())), true);
        hash.update(CONTEXT);
        hash.update(reveal);
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(hash.digest(desktop), "HmacSHA256"));
        byte[] prk = mac.doFinal(agreement.generateSecret());
        mac.init(new SecretKeySpec(prk, "HmacSHA256"));
        mac.update(CONTEXT);
        mac.update((byte) 1);
        byte[] material = mac.doFinal();
        out.write(reveal);
        out.flush();
        return material;
    }

    interface Prompt { void show(String digits) throws Exception; }

    String exchange(DesktopAccounts inbox, Prompt prompt) throws Exception {
        DataInputStream in = new DataInputStream(socket.getInputStream());
        DataOutputStream out = new DataOutputStream(socket.getOutputStream());
        socket.setSoTimeout(7000);
        byte[] material = handshake(in, out);
        long number = comparisonNumber(material);
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
        prompt.show(String.format(Locale.ROOT, "%05d", number));
        socket.setSoTimeout(60_000);
        if (in.read() != 1) throw new IOException();
        // After approval the PC sends nothing until it receives our challenge.
        // Watch for an early disconnect while the user is still deciding.
        socket.setSoTimeout(300);
        while (!decision.await(1, TimeUnit.MILLISECONDS) && System.nanoTime() < deadline) {
            try {
                in.read();
                throw new IOException();
            } catch (SocketTimeoutException waiting) { /* Check the local decision again. */ }
        }
        if (cancelled || !accepted || System.nanoTime() >= deadline) throw new SocketTimeoutException();
        socket.setSoTimeout(5000);
        inbox.authorize(Arrays.copyOf(material, 16));
        try {
            if (cancelled) throw new IOException();
            return inbox.exchange(in, out);
        } finally { inbox.cancel(); }
    }

    private static long comparisonNumber(byte[] material) {
        return (java.nio.ByteBuffer.wrap(material, 16, 4).getInt() & 0xffffffffL) % 100_000;
    }
}
