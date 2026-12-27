package pt.ynotv.tv;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class DesktopAccountsTest {
    private Context context;
    private SecretKey key;
    private DesktopAccounts inbox;
    private File file;

    @Before public void setup() throws Exception {
        context = RuntimeEnvironment.getApplication();
        file = new File(context.getNoBackupFilesDir(), "desktop-accounts.bin");
        key = KeyGenerator.getInstance("AES").generateKey();
        inbox = new DesktopAccounts(context, create -> key);
    }

    @After public void cleanup() { new android.util.AtomicFile(file).delete(); }

    private static String receive(ServerSocket server, DesktopAccounts receiver) throws Exception {
        try (Socket client = server.accept()) {
            client.setSoTimeout(5000);
            return receiver.exchange(new DataInputStream(client.getInputStream()),
                    new DataOutputStream(client.getOutputStream()));
        }
    }

    static String request(DesktopAccounts inbox, byte[] key, JSONObject request) throws Exception {
        InetAddress local = InetAddress.getLoopbackAddress();
        try (ServerSocket server = new ServerSocket(0, 1, local);
             Socket client = new Socket(local, server.getLocalPort())) {
            client.setSoTimeout(5000);
            FutureTask<String> response = new FutureTask<>(() -> receive(server, inbox));
            new Thread(response).start();
            DataInputStream in = new DataInputStream(client.getInputStream());
            DataOutputStream out = new DataOutputStream(client.getOutputStream());
            byte[] aad = new byte[21];
            in.readFully(aad, 0, 20);
            assertEquals("YTV1", new String(aad, 0, 4, StandardCharsets.US_ASCII));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            SecretKeySpec secret = new SecretKeySpec(key, "AES");
            cipher.init(Cipher.ENCRYPT_MODE, secret);
            cipher.updateAAD(aad);
            byte[] packet = cipher.doFinal(request.toString().getBytes(StandardCharsets.UTF_8));
            out.writeInt(packet.length + 12);
            out.write(cipher.getIV());
            out.write(packet);
            out.flush();
            int size = in.readInt();
            byte[] iv = new byte[12], encrypted = new byte[size - 12];
            in.readFully(iv);
            in.readFully(encrypted);
            aad[20] = 1;
            cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, iv));
            cipher.updateAAD(aad);
            String answer = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
            assertEquals(answer.equals("ok") ? request.getString("op") : "", response.get(3, TimeUnit.SECONDS));
            return answer;
        }
    }

    static byte[] pair(DesktopAccounts inbox) throws Exception {
        String code = inbox.invite().replaceAll("\\s", "");
        byte[] invitation = new byte[16], token = new byte[16];
        JSONArray bytes = new JSONArray();
        for (int i = 0; i < 16; i++) {
            invitation[i] = (byte) Integer.parseInt(code.substring(2*i, 2*i+2), 16);
            token[i] = (byte) (i+200);
            bytes.put(token[i] & 255);
        }
        assertEquals("ok", request(inbox, invitation, new JSONObject().put("op", "pair").put("key", bytes)));
        return token;
    }

    @Test public void savingIsAtomicAndDoesNotActivateAnAccount() throws Exception {
        byte[] token = pair(inbox);
        JSONObject item = new JSONObject().put("id","one").put("name","Test")
                .put("kind","xtream").put("url","https://example.org").put("username","one user")
                .put("password","example-secret");
        JSONArray accounts = new JSONArray().put(item);
        JSONObject send = new JSONObject().put("op","send").put("sources", accounts);
        assertEquals("ok", request(inbox, token, send));
        String slot = inbox.accounts().get(0).slot;
        assertTrue(inbox.accounts().get(0).source.url.contains("username=one+user"));
        assertFalse(new String(Files.readAllBytes(file.toPath()), StandardCharsets.ISO_8859_1).contains("example-secret"));
        LibraryStore library = new LibraryStore(context, create -> key);
        assertNull(library.load());
        assertNull(library.forSlot(context, slot).load());
        item.put("password","new-secret");
        assertEquals("ok", request(inbox, token, send));
        assertEquals(slot, inbox.accounts().get(0).slot);
        item.put("name","Should not persist");
        accounts.put(new JSONObject().put("id","bad").put("kind","stalker").put("url","https://example.org").put("mac","bad"));
        assertEquals("invalid", request(inbox, token, send));
        DesktopAccounts restored = new DesktopAccounts(context, create -> key);
        restored.load();
        assertTrue(restored.paired());
        assertEquals(1, restored.accounts().size());
        assertTrue(restored.accounts().get(0).label.startsWith("Test"));
        assertTrue(restored.accounts().get(0).source.url.contains("new-secret"));
        restored.disconnect();
        assertFalse(restored.paired());
        assertEquals(1, restored.accounts().size());
        restored.remove(slot);
        assertTrue(restored.accounts().isEmpty());
    }

    @Test public void cancelledInviteAndUnknownSenderCannotDeliver() throws Exception {
        inbox.invite();
        inbox.cancel();
        JSONObject ping = new JSONObject().put("op", "ping");
        assertThrows(IOException.class, () -> request(inbox, new byte[16], ping));
        byte[] token = pair(inbox);
        assertThrows(IOException.class, () -> request(inbox, new byte[16], ping));
        assertEquals("ok", request(inbox, token, ping));
        assertTrue(inbox.accounts().isEmpty());
    }

    @Test public void windowsSenderInterop() throws Exception {
        String sender = System.getenv("YNOTV_TEST_SENDER");
        assumeTrue(sender != null && !sender.isEmpty());
        try (ServerSocket server = new ServerSocket(49827, 1, InetAddress.getByName("127.0.0.1"))) {
            server.setSoTimeout(9000);
            ProcessBuilder builder = new ProcessBuilder(sender, "--ignored", "--exact", "tv_link::tests::tv_loopback");
            builder.environment().put("YNOTV_TEST_INVITE", inbox.invite().replaceAll("\\s", ""));
            Process process = builder.start();
            try {
                for (String op : Arrays.asList("pair","ping","send","send")) assertEquals(op, receive(server, inbox));
                assertTrue(process.waitFor(5, TimeUnit.SECONDS));
                assertEquals(0, process.exitValue());
                assertEquals(2, inbox.accounts().size());
                assertTrue(inbox.accounts().get(0).label.startsWith("Edited"));
                assertTrue(inbox.accounts().get(1).source.isPortal());
            } finally { process.destroy(); }
        }
    }
}
