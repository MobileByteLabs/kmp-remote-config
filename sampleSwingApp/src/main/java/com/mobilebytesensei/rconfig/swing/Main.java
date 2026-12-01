package com.mobilebytesensei.rconfig.swing;

import com.mobilebytelabs.remoteconfig.RConfigOptions;
import com.mobilebytelabs.remoteconfig.java.RConfig;
import com.mobilebytelabs.remoteconfig.views.RConfigSwing;

import javax.swing.*;
import javax.swing.table.DefaultTableModel;
import java.awt.*;
import java.util.HashMap;
import java.util.Map;
import java.util.TreeSet;

public final class Main {
    private static final DefaultTableModel values = new DefaultTableModel(new Object[] {"Key", "Value", "Source"}, 0);
    private static final JLabel status = new JLabel("fetching…");
    private static final JLabel updates = new JLabel("real-time: listening");

    public static void main(String[] args) {
        RConfigOptions options = new RConfigOptions(
                "rck_test_6ru6HtYkl9xYJLvdAawTxiyJGyUgoj1E", "com.mobilebytesensei.rconfig", "1.0.0");
        options.setPlatform("desktop");
        Map<String, Object> defaults = new HashMap<>();
        defaults.put("max_upload_mb", 50);
        defaults.put("checkout_copy", "Proceed to checkout");
        options.setDefaults(defaults);
        RConfig rc = RConfig.initialize(options);

        SwingUtilities.invokeLater(() -> {
            JFrame frame = new JFrame("rconfig — Java + Swing");
            frame.setDefaultCloseOperation(WindowConstants.EXIT_ON_CLOSE);

            JPanel top = new JPanel(new BorderLayout(8, 8));
            top.setBorder(BorderFactory.createEmptyBorder(12, 12, 12, 12));
            JButton fetch = new JButton("Fetch");
            fetch.addActionListener(e -> fetch(rc));
            JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT));
            bar.add(fetch);
            bar.add(status);
            bar.add(updates);
            top.add(bar, BorderLayout.NORTH);
            top.add(new JScrollPane(new JTable(values)), BorderLayout.CENTER);

            // The delivered template, rendered by the library's ComposePanel.
            JComponent templates = RConfigSwing.templatePanel(rc);
            templates.setPreferredSize(new Dimension(720, 360));

            frame.getContentPane().add(top, BorderLayout.CENTER);
            frame.getContentPane().add(templates, BorderLayout.SOUTH);
            frame.setSize(760, 720);
            frame.setLocationRelativeTo(null);
            frame.setVisible(true);

            // `--capture <png>`: write the window to a PNG once it has settled (render proof).
            if (args.length == 2 && args[0].equals("--capture")) capture(frame, args[1]);

            rc.addOnConfigUpdateListener(keys -> {
                rc.activate();
                updates.setText("real-time: updated " + keys);
                render(rc);
            });
            render(rc);
            fetch(rc);
        });
    }

    private static void capture(JFrame frame, String path) {
        new Timer(9000, e -> {
            try {
                Rectangle r = frame.getBounds();
                java.awt.image.BufferedImage img = new Robot().createScreenCapture(r);
                javax.imageio.ImageIO.write(img, "png", new java.io.File(path));
                System.out.println("captured " + path);
            } catch (Exception ex) {
                ex.printStackTrace();
            }
            ((Timer) e.getSource()).stop();
        }).start();
    }

    private static void fetch(RConfig rc) {
        rc.fetchAndActivate((changed, error) -> {
            status.setText(error != null ? "fetch failed: " + error.getMessage()
                    : "last fetch: " + rc.getLastFetchStatus() + (changed ? " · activated" : ""));
            render(rc);
        });
    }

    private static void render(RConfig rc) {
        values.setRowCount(0);
        for (String key : new TreeSet<>(rc.getKeys())) {
            values.addRow(new Object[] {key, rc.getString(key), rc.getSource(key).name()});
        }
    }
}
