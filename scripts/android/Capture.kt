package com.nasooholabi.saddlebag

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.TileService
import android.widget.RemoteViews

private fun Context.openLedger(action: String) =
  Intent(Intent.ACTION_VIEW, Uri.parse("saddlebag://$action"), this, MainActivity::class.java)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)

private fun Context.launcher(action: String) = PendingIntent.getActivity(
  this, 0, openLedger(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
)

class ScratchTile : TileService() {
  @Suppress("DEPRECATION")
  override fun onClick() {
    super.onClick()
    unlockAndRun {
      if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(launcher("scratch"))
      else startActivityAndCollapse(openLedger("scratch"))
    }
  }
}

class CaptureWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    val views = RemoteViews(context.packageName, R.layout.capture_widget)
    views.setOnClickPendingIntent(R.id.scratch, context.launcher("scratch"))
    views.setOnClickPendingIntent(R.id.expense, context.launcher("expense"))
    views.setOnClickPendingIntent(R.id.chat, context.launcher("chat"))
    for (id in ids) manager.updateAppWidget(id, views)
  }
}
