package pt.ynotv.tv;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.NetworkCapabilities;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;

import java.net.Inet4Address;
import java.net.InetAddress;

/** Android advertises only the private LAN endpoint of the foreground app. */
final class DeviceDiscovery {
    static final int PORT = 49827;
    private final Context context;
    private final NsdManager manager;
    private NsdManager.RegistrationListener registration;
    private String advertised;
    private boolean paired;

    DeviceDiscovery(Context context) {
        this.context = context;
        manager = context.getSystemService(NsdManager.class);
    }

    InetAddress address() {
        ConnectivityManager connectivity = context.getSystemService(ConnectivityManager.class);
        if (connectivity == null) return null;
        android.net.Network network = connectivity.getActiveNetwork();
        if (network == null) return null;
        NetworkCapabilities caps = connectivity.getNetworkCapabilities(network);
        if (caps == null || !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return null;
        LinkProperties properties = connectivity.getLinkProperties(network);
        if (properties != null) for (LinkAddress link : properties.getLinkAddresses()) {
            InetAddress ip = link.getAddress();
            if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) return ip;
        }
        return null;
    }

    static NsdServiceInfo service(Context context, String address, String proof) {
        NsdServiceInfo info = new NsdServiceInfo();
        String kind = DeviceUi.television(context) ? "tv"
                : context.getResources().getConfiguration().smallestScreenWidthDp >= 600 ? "tablet" : "phone";
        String model = Build.MODEL == null ? "Android" : Build.MODEL;
        if (model.length() > 44) model = model.substring(0, 44);
        info.setServiceName("ynoTV " + kind + " " + address);
        info.setServiceType("_ynotv._tcp.");
        info.setPort(PORT);
        info.setAttribute("v", "2");
        info.setAttribute("kind", kind);
        info.setAttribute("model", model);
        info.setAttribute("ip", address);
        if (!proof.isEmpty()) info.setAttribute("link", proof);
        return info;
    }

    synchronized void publish(String address, DesktopAccounts inbox) {
        if (manager == null || (address.equals(advertised) && paired == inbox.paired())) return;
        stop();
        NsdManager.RegistrationListener listener = new NsdManager.RegistrationListener() {
            @Override public void onServiceRegistered(NsdServiceInfo info) { }
            @Override public void onServiceUnregistered(NsdServiceInfo info) { }
            @Override public void onUnregistrationFailed(NsdServiceInfo info, int error) { }
            @Override public void onRegistrationFailed(NsdServiceInfo info, int error) {
                synchronized (DeviceDiscovery.this) {
                    if (registration == this) { registration = null; advertised = null; }
                }
            }
        };
        try {
            NsdServiceInfo info = service(context, address, inbox.discoveryTag());
            paired = inbox.paired();
            advertised = address;
            registration = listener;
            manager.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener);
        } catch (RuntimeException | java.security.GeneralSecurityException error) {
            registration = null;
            advertised = null; // DNS-SD may be disabled. Manual IP still works.
        }
    }

    synchronized void stop() {
        NsdManager.RegistrationListener old = registration;
        registration = null;
        advertised = null;
        if (old != null) {
            try { manager.unregisterService(old); } catch (RuntimeException ignored) { }
        }
    }
}
