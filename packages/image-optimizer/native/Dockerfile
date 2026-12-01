FROM public.ecr.aws/amazonlinux/amazonlinux:2023 AS build
RUN dnf install -y gcc gcc-c++ make cmake tar gzip && dnf clean all
ENV RUSTUP_HOME=/rustup CARGO_HOME=/cargo PATH=/cargo/bin:$PATH
COPY rust-toolchain.toml /work/rust-toolchain.toml
WORKDIR /work
RUN curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none \
  && rustup toolchain install "$(grep channel rust-toolchain.toml | cut -d'"' -f2)" --profile minimal
COPY Cargo.toml Cargo.lock build.rs ./
COPY src src
RUN --mount=type=cache,target=/cargo/registry --mount=type=cache,target=/work/target \
  cargo build --release --locked \
  && cp target/release/libimage_native.so /image-native.node

FROM scratch
COPY --from=build /image-native.node /native.node
