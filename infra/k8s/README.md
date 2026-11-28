# Kubernetes development

Context used: `kubernetes-admin@kubernetes`. Namespace: `screech-dev`. Requested host: **voice.masivo.com.ar**. This follows the existing coffee-api/authsrv setup: Traefik `IngressRoute`, TLS with the `letsEncrypt` resolver, a MetalLB **LoadBalancer** Service, and the `regcred` registry credential. The external Traefik watcher only publishes LoadBalancer services; do not install another ingress controller.

## Build and deploy

From the project root, first check `kubectl config current-context`.

```bash
kubectl apply -f infra/k8s/namespace.yaml
python3 scripts/k8s-build.py --image registry.dumont.com.ar:5000/screech:YOUR_UNIQUE_TAG
kubectl logs -f -n screech-dev job/NAME_PRINTED_BY_SCRIPT -c build
kubectl wait -n screech-dev --for=condition=complete job/NAME_PRINTED_BY_SCRIPT --timeout=1200s
python3 scripts/k8s-deploy.py --image registry.dumont.com.ar:5000/screech:YOUR_UNIQUE_TAG
```

The build uses the repository Dockerfile inside a Job, without a local Docker daemon. The image contains the API/SPA and LiveKit 1.13.11 binary; both deployments use the same image. The Kaniko builder pinned to v1.23.2 is used for this development environment; consider replacing it with a maintained builder for the production supply chain. The Job and source ConfigMap are removed by TTL/ownerReference after one hour. The uploaded source excludes `.env`, databases, and local binaries.

The registry is private HTTP. The nodes already have DNS resolution and insecure-registry settings for `registry.dumont.com.ar:5000` (10.10.50.13). The builder uses a hostAlias because that name does not resolve through DNS. `regcred` is copied from coffee-api-dev without printing or saving its contents to files. No additional API key is needed as long as that credential permits pushes.

The deploy creates a random LiveKit secret only if one does not already exist; it never replaces the secret on redeploy. Do not import the ngrok `.env` into the cluster. Non-secret configuration is stored in `screech-config`; credentials are stored in `screech-livekit`. Redis is disabled. For TURN, add the TURN_* variables to the Secret and restart LiveKit. Do not expose keys in versioned manifests.

## Persistence and networking

- API: one replica, Recreate strategy, and a 1 Gi RWO PVC using the Longhorn storage class, mounted at `/app/data`. SQLite persists when pods are replaced. Do not delete the PVC during updates; back it up before format changes. This is a new development database; channels from the local environment were not copied.
- LiveKit: one replica, Recreate strategy, hostNetwork, and fixed node `kube-lab-node1` (10.10.60.108). Media uses **7881/TCP and 7882/UDP**. DNS is `ClusterFirstWithHostNet`. `enableServiceLinks: false` prevents Kubernetes from injecting `LIVEKIT_PORT=tcp://...` and breaking the binary's parser.
- Signaling: browser → HTTPS/WSS `voice.masivo.com.ar/livekit` → Traefik → Service screech → GET WebSocket proxy → Service livekit:7880.
- Exposure: Traefik `IngressRoute` CRD with the `traefik.e2e/host` annotation and `letsEncrypt` resolver. MetalLB assigned **10.10.60.212** to screech. That IP is the HTTP backend, not the media destination.
- For clients outside the LAN, the network must forward 7881/TCP and 7882/UDP to **10.10.60.108**, or provide TURN. HTTPS ingress does not carry WebRTC. Internal candidates are advertised to LAN clients and external candidates through STUN.

## Verification and initial state

```bash
kubectl get pods,pvc,services -n screech-dev
kubectl logs -n screech-dev deployment/livekit --tail=30
curl http://10.10.60.212/api/config
node --import tsx scripts/check-signal.ts http://10.10.60.212 ws://10.10.60.212/livekit
curl https://voice.masivo.com.ar/api/config
```

Initial image: `registry.dumont.com.ar:5000/screech:dev-20261107-01`, digest `sha256:8357824d3435a98d0fc46e56108fe14e66b27d94ecb14a8727ebb8416c7723c6`.

Pods were verified Ready, the PVC Bound, the API responded over HTTP, and a real SDK signaling join against the VIP succeeded. The API pod was also replaced and the previously created channel remained in SQLite, validating persistent storage. The public HTTPS check timed out, as did 10.10.50.13:80/443 from the host and pod; the certificate and external watcher could not be validated. Public DNS resolves to 24.232.164.103. The external production host was not modified. Edge routing still needs validation, and audio must be tested from a remote browser; deploying to Kubernetes alone does not resolve NAT.

API/web update: image `dev-20261107-02`, digest `sha256:20351d5b8b1c1ff434c2b2d7908016c9ee83e2c63dd0922de88022a05dfb8632`, fixes the microphone source by publishing AudioWorklet audio. Validated in a browser with simulated audio against the real cluster service. LiveKit retains image01 because the change affects only the frontend.

API/web update `dev-20261107-03` (digest `sha256:7549879fc5bb98947ad3e53e74e7d684e0a848236aa77fd781d2b1d4c0bd187e`): automatically restores the channel from the URL after reload, after verifying that it exists. An expired or missing channel returns to home; temporary errors preserve the code. Verified in a browser.

API/web update `dev-20261107-04` (digest `sha256:416c934e7bd1871e127224763b494f0eba9f65051c2051073b4239ab0281306c`): adds a “Copy link” button to the right of the channel ID, with a direct URL and confirmation. Clipboard behavior and layout at 320/390/1024px were verified in a browser.

API/web update `dev-20261107-06` (digest `sha256:b8a1b29ad4ac4496cf1825d3c68f20475c3d8142d1291706fc4f2b387b525c29`): enables the microphone on entry, closes the audio notice when playback is enabled, adds an always-on screen control, and stores/restores the operator name in localStorage during join. Browser tests with simulated audio verified permissions, retry, playback, and persistence; WakeLock was tested with simulated release and rejection.
