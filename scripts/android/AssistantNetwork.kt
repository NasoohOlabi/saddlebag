package com.nasooholabi.saddlebag.stable

import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import java.util.concurrent.TimeUnit
import okhttp3.RequestBody
import okio.BufferedSink

// OkHttp can silently replay a buffered POST after losing the HTTP/2
// connection. A generation may already be billable by then. Mark only
// Responses uploads one-shot, keeping normal connection setup and pooling.
fun installAssistantNetwork(context: Context) {
    OkHttpClientProvider.setOkHttpClientFactory {
        OkHttpClientProvider.createClientBuilder(context).addInterceptor { chain ->
            val request = chain.request()
            val body = request.body
            val path = request.url.encodedPath
            val modelRequest = path == "/v1/responses" || path == "/v1/saddlebag/responses"
            if (request.method != "POST" || !modelRequest || body == null) {
                return@addInterceptor chain.proceed(request)
            }
            val once = object : RequestBody() {
                override fun isOneShot() = true
                override fun contentType() = body.contentType()
                override fun contentLength() = body.contentLength()
                override fun writeTo(sink: BufferedSink) = body.writeTo(sink)
            }
            // Expo returns from fetch when headers arrive. Bound idle reads
            // here so a stalled body can still time out after that point.
            chain.withConnectTimeout(30, TimeUnit.SECONDS)
                .withWriteTimeout(2, TimeUnit.MINUTES)
                .withReadTimeout(4, TimeUnit.MINUTES)
                .proceed(request.newBuilder().post(once).build())
        }.build()
    }
}
