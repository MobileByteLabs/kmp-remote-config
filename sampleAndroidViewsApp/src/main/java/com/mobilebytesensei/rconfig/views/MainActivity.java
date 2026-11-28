package com.mobilebytesensei.rconfig.views;

import android.os.Bundle;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;

import com.mobilebytelabs.remoteconfig.RConfigOptions;
import com.mobilebytelabs.remoteconfig.java.ListenerHandle;
import com.mobilebytelabs.remoteconfig.java.RConfig;
import com.mobilebytelabs.remoteconfig.views.RConfigViews;

import java.util.HashMap;
import java.util.Map;
import java.util.TreeSet;

public class MainActivity extends ComponentActivity {

    private RConfig rc;
    private ListenerHandle updates;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        // The key is bound to the shared sample package; a test key skips attestation.
        RConfigOptions options = new RConfigOptions(
                "rck_test_6ru6HtYkl9xYJLvdAawTxiyJGyUgoj1E", "com.mobilebytesensei.rconfig", "1.0.0");
        options.setPlatform("android");
        Map<String, Object> defaults = new HashMap<>();
        defaults.put("welcome_banner_enabled", false);
        defaults.put("max_upload_mb", 50);
        defaults.put("checkout_copy", "Proceed to checkout");
        options.setDefaults(defaults);
        rc = RConfig.initialize(options);

        FrameLayout templates = findViewById(R.id.templates);
        templates.addView(RConfigViews.templateHost(this, rc));

        findViewById(R.id.fetch).setOnClickListener(v -> fetch());
        updates = rc.addOnConfigUpdateListener(keys -> {
            rc.activate();
            ((TextView) findViewById(R.id.updates)).setText("real-time: updated " + keys);
            Toast.makeText(this, "Updated: " + keys, Toast.LENGTH_SHORT).show();
            render();
        });

        render();
        fetch();
    }

    private void fetch() {
        rc.fetchAndActivate((changed, error) -> {
            String status = error != null ? "fetch failed: " + error.getMessage()
                    : "last fetch: " + rc.getLastFetchStatus() + (changed ? " · activated" : "");
            ((TextView) findViewById(R.id.status)).setText(status);
            render();
        });
    }

    private void render() {
        LinearLayout values = findViewById(R.id.values);
        values.removeAllViews();
        for (String key : new TreeSet<>(rc.getKeys())) {
            TextView row = new TextView(this);
            row.setText(key + " = " + rc.getString(key) + "  · " + rc.getSource(key).name());
            row.setPadding(0, 6, 0, 6);
            values.addView(row);
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        rc.flushEvents();
    }

    @Override
    protected void onDestroy() {
        updates.remove();
        super.onDestroy();
    }
}
