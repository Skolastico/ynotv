package pt.ynotv.tv;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Pattern;

/** Only the provider's registered MAC is used. It never changes the network interface. */
final class SourceSpec {
    private static final Pattern MAC = Pattern.compile(
            "(?i)(?:[0-9a-f]{12}|[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\\1){4}[0-9a-f]{2}|[0-9a-f]{4}(?:\\.[0-9a-f]{4}){2})");
    final String url;
    final String epg;
    final String mac;

    private SourceSpec(String url, String epg, String mac) {
        this.url = url;
        this.epg = epg;
        this.mac = mac;
    }

    static SourceSpec playlist(String url, String guide) {
        if (!Feeds.validUrl(url) || !validGuide(guide)) throw new IllegalArgumentException("Invalid playlist or guide address.");
        return new SourceSpec(url, guide == null ? "" : guide, "");
    }

    static SourceSpec portal(String address, String mac, String guide) {
        String url = address.trim();
        if (!url.contains("://")) url = "https://" + url;
        if (!Feeds.validUrl(url) || !validGuide(guide)) throw new IllegalArgumentException("Invalid portal or guide address.");
        URI parsed = URI.create(url);
        if (parsed.getUserInfo() != null || parsed.getQuery() != null || parsed.getFragment() != null) {
            throw new IllegalArgumentException("Use the portal URL without credentials, query or fragment.");
        }
        return new SourceSpec(url.replaceFirst("/+$", ""), guide == null ? "" : guide, normalizedMac(mac));
    }

    static String normalizedMac(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (!MAC.matcher(value).matches()) throw new IllegalArgumentException("Invalid MAC address.");
        String digits = value.replace(".", "").replace(":", "").replace("-", "").toUpperCase(Locale.ROOT);
        if (digits.equals("000000000000") || digits.equals("FFFFFFFFFFFF")) {
            throw new IllegalArgumentException("Invalid MAC address.");
        }
        StringBuilder formatted = new StringBuilder(17);
        for (int i = 0; i < digits.length(); i += 2) {
            if (i > 0) formatted.append(':');
            formatted.append(digits, i, i + 2);
        }
        return formatted.toString();
    }

    private static boolean validGuide(String guide) {
        return guide == null || guide.isEmpty() || Feeds.validUrl(guide);
    }

    boolean isPortal() { return !mac.isEmpty(); }
    boolean sameConnection(SourceSpec other) {
        return other != null && url.equals(other.url) && mac.equals(other.mac);
    }

    SourceSpec withGuide(String guide) {
        return isPortal() ? portal(url, mac, guide) : playlist(url, guide);
    }
}
